import ActivityKit
import CoreLocation
import UIKit

/// Timing notes for the simulator test; does nothing in normal use.
func note(_ text: @autoclosure () -> String) {
    guard simulated, let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
    let song = Date.now.timeIntervalSince(Fake.start), line = String(format: "%.2f ", song) + text() + "\n", f = dir.appending(path: "notes.txt")
    if let h = try? FileHandle(forWritingTo: f) { h.seekToEndOfFile(); h.write(Data(line.utf8)); try? h.close() } else { try? Data(line.utf8).write(to: f) }
}

/// Follows Spotify and keeps the lock screen card in step, also while the phone is locked.
@MainActor final class Engine: NSObject, CLLocationManagerDelegate {
    static let shared = Engine()
    private var track: Track?, lines: [Line] = [], lyricsState = "", playing = false, base = 0.0, at = Date.now
    private var card = LyricsActivity.ContentState(), activity: Activity<LyricsActivity>?, born = Date.now, sent = -2, lastSend = Date.distantPast
    private var active = false, heardPage = Date.distantPast, stopped: Date? = .now, blockedUntil = Date.distantPast
    private var poller: Task<Void, Never>?, ticker: Task<Void, Never>?, loader: Task<Void, Never>?, sender: Task<Void, Never>?, watcher: Task<Void, Never>?
    private let place = CLLocationManager()
    private var on: Bool { get { UserDefaults.standard.object(forKey: "lock") as? Bool ?? true } set { UserDefaults.standard.set(newValue, forKey: "lock") } }
    private var offset: Double { UserDefaults.standard.double(forKey: "offset") }
    private var position: Double { playing ? base + Date.now.timeIntervalSince(at) : base }

    private override init() {
        super.init()
        place.delegate = self
        place.desiredAccuracy = kCLLocationAccuracyThreeKilometers; place.distanceFilter = 5000   // cell-tower only: tiny battery cost
        place.pausesLocationUpdatesAutomatically = false
        card.style = UserDefaults.standard.integer(forKey: "display")
        Task { for old in Activity<LyricsActivity>.activities { await old.end(nil, dismissalPolicy: .immediate) } }
    }

    // MARK: From the app and the page
    func scene(active a: Bool) {
        note("active=\(a) location=\(place.authorizationStatus.rawValue)")
        active = a; heardPage = .distantPast
        if a { if stopped != nil { stopped = .now }; begin() }
    }
    func begin() {
        Task { guard await Spotify.shared.signedIn, on else { return }; stayAwake(); showCard(); run() }
    }
    func finish() {
        poller?.cancel(); poller = nil; ticker?.cancel(); ticker = nil; loader?.cancel(); watcher?.cancel(); track = nil; lines = []; playing = false; sent = -2
        place.stopUpdatingLocation(); place.allowsBackgroundLocationUpdates = false
        if let a = activity { activity = nil; Task { await a.end(nil, dismissalPolicy: .immediate) } }
    }
    func settings(_ b: [String: Any]) {
        if simulated { return }
        if let d = b["display"] as? Int { UserDefaults.standard.set(d, forKey: "display"); if card.style != d { card.style = d; push(force: true) } }
        if let o = b["offset"] as? Double { UserDefaults.standard.set(o, forKey: "offset") }
        if let l = b["lock"] as? Bool, l != on { on = l; if l { stopped = .now; begin() } else { finish() } }
    }
    func fromPage(_ b: [String: Any]) {
        guard on, active, let id = b["id"] as? String, let pos = b["pos"] as? Double, let d = b["duration"] as? Double else { return }
        heardPage = .now
        let t = Track(id: id, title: b["title"] as? String ?? "", artist: b["artist"] as? String ?? "", artists: b["artists"] as? String ?? "", album: b["album"] as? String ?? "", art: b["art"] as? String ?? "", duration: d)
        apply(Playback(track: t, position: pos, playing: b["playing"] as? Bool ?? false, at: .now))
    }
    func control(_ c: Control) async {
        let was = playing
        note("button \(c.rawValue)")
        if c == .toggle { base = position; at = .now; playing.toggle(); push(force: true) }
        do { try await Spotify.shared.send(c, playing: was) } catch { if c == .toggle { base = position; at = .now; playing = was; push(force: true) } }
        try? await Task.sleep(for: .milliseconds(450)); await poll()
    }

    // MARK: Following Spotify
    private func run() {
        guard poller == nil else { return }
        poller = Task { [weak self] in
            while !Task.isCancelled, let self {
                // While the page is open it does the asking; twice as many requests could hit Spotify's limit.
                if !(self.active && Date.now.timeIntervalSince(self.heardPage) < 8) { await self.poll() }
                if let s = self.stopped, Date.now.timeIntervalSince(s) > 900, !self.active { self.finish(); return }
                let left = self.playing ? (self.track?.duration ?? 0) - self.position + 0.4 : 99
                try? await Task.sleep(for: .seconds(max(0.6, min(self.playing ? 3 : 5, left))))
            }
        }
    }
    private func poll() async {
        guard Date.now > blockedUntil else { return }
        do {
            if let p = try await Spotify.shared.now() { apply(p) } else if playing { base = position; at = .now; playing = false; stopped = .now; push(force: true) }
        } catch Spotify.Failure.busy(let s) { blockedUntil = .now.addingTimeInterval(s) }
        catch Spotify.Failure.signin { finish() } catch {}
    }
    private func apply(_ p: Playback) {
        let jumped = abs(p.position + (p.playing ? Date.now.timeIntervalSince(p.at) : 0) - position) > 0.7, flipped = p.playing != playing, new = p.track.id != track?.id
        if new || jumped || flipped || !p.playing { base = p.position; at = p.at }
        else { let drift = p.position + Date.now.timeIntervalSince(p.at) - position; base += drift * 0.25 }
        playing = p.playing; stopped = p.playing ? nil : (stopped ?? .now)
        UIApplication.shared.isIdleTimerDisabled = active && playing
        if new { track = p.track; load(p.track) }
        if new || jumped || flipped { push(force: true) }
        if new || jumped || flipped || ticker == nil { tick() }
    }
    private func load(_ t: Track) {
        lines = []; lyricsState = "Finding lyrics"; card.art = nil; loader?.cancel()
        loader = Task { [weak self] in
            async let cover = Cover.load(t.art)
            var found: [Line]?
            for wait in [0.0, 2, 5] { if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }; found = try? await Lyrics.fetch(t); if found != nil || Task.isCancelled { break } }
            guard let self, !Task.isCancelled, self.track?.id == t.id else { return }
            self.lines = found ?? []; self.lyricsState = found == nil ? "Can't reach the lyrics" : self.lines.isEmpty ? "No synced lyrics" : "\u{266A}"
            if let c = await cover, !Task.isCancelled, self.track?.id == t.id { self.card.art = c.0; self.card.c1 = c.1; self.card.c2 = c.2 }
            self.push(force: true); self.tick()
        }
    }
    /// Sleeps until the next line is due, then shows it.
    private func tick() {
        ticker?.cancel()
        ticker = Task { [weak self] in
            while !Task.isCancelled, let self {
                self.push()
                guard self.playing, let n = self.lines.first(where: { $0.start > self.lyricTime }) else { try? await Task.sleep(for: .seconds(1)); continue }
                try? await Task.sleep(for: .seconds(min(max(n.start - self.lyricTime, 0.03), 5)))
            }
        }
    }
    private var lyricTime: Double { position + offset + 0.25 }     // a touch early: the card takes a moment to change

    // MARK: The card
    private func stayAwake() {
        switch place.authorizationStatus {
        case .notDetermined: if active { place.requestWhenInUseAuthorization() }
        case .authorizedWhenInUse, .authorizedAlways: place.allowsBackgroundLocationUpdates = true; place.showsBackgroundLocationIndicator = false; place.startUpdatingLocation()
        default: break
        }
    }
    private func showCard() {
        guard active, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        // iOS ends a card after 8 hours, so opening the app replaces one that is getting old.
        if let a = activity { if Date.now.timeIntervalSince(born) < 3600 { return }; activity = nil; Task { await a.end(nil, dismissalPolicy: .immediate) } }
        guard let a = try? Activity.request(attributes: LyricsActivity(), content: .init(state: card, staleDate: nil)) else { return }
        activity = a; born = .now; sent = -2; push(force: true)
        watcher?.cancel()
        watcher = Task { [weak self] in for await s in a.activityStateUpdates where s == .ended || s == .dismissed { if self?.activity?.id == a.id { self?.activity = nil }; return } }
    }
    private func push(force: Bool = false) {
        guard activity != nil else { return }
        let i = lines.lastIndex { $0.start <= lyricTime } ?? -1
        guard force || i != sent else { return }
        sent = i
        if let t = track {
            card.title = String(t.title.prefix(60)); card.artist = String(t.artists.prefix(60))
            let now = i >= 0 ? lines[i].text : ""
            card.line = String((lines.isEmpty ? lyricsState : now.isEmpty ? "\u{266A}" : now).prefix(130))
            card.next = String((lines.dropFirst(i + 1).first { !$0.text.isEmpty }?.text ?? "").prefix(90))
            card.playing = playing; card.start = .now.addingTimeInterval(-position); card.end = card.start.addingTimeInterval(max(t.duration, 1)); card.paused = t.duration > 0 ? position / t.duration : 0
        }
        if !force || playing { card.beat += 1 }
        // Bunched changes become one update, always carrying the newest line.
        guard sender == nil else { return }
        let wait = max(0, 0.7 - Date.now.timeIntervalSince(lastSend))
        sender = Task { [weak self] in
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
            guard let self else { return }
            self.sender = nil; self.lastSend = .now
            let c = self.card, bytes = (try? JSONEncoder().encode(c).count) ?? 0
            note("send playing=\(c.playing) bytes=\(bytes) \(c.title): \(c.line)")
            await self.activity?.update(.init(state: c, staleDate: nil))
            note("sent #\(c.beat)")
        }
    }

    // MARK: Location, used only to keep running; positions are thrown away
    nonisolated func locationManagerDidChangeAuthorization(_ m: CLLocationManager) { Task { @MainActor in if self.activity != nil { self.stayAwake() } } }
    nonisolated func locationManager(_ m: CLLocationManager, didUpdateLocations l: [CLLocation]) {}
    nonisolated func locationManager(_ m: CLLocationManager, didFailWithError e: Error) {}
}
