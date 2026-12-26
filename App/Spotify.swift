import Foundation
import Security

struct Token: Codable {
    var access: String, refresh: String, until: Double, client: String      // until: ms since 1970, as on the page
    init?(_ any: Any?, client: Any?) {
        guard let d = any as? [String: Any], let a = d["access"] as? String, let r = d["refresh"] as? String,
              let u = d["until"] as? Double, let c = client as? String else { return nil }
        access = a; refresh = r; until = u; self.client = c
    }
}

struct Track: Equatable { var id = "", title = "", artist = "", artists = "", album = "", art = ""; var duration = 0.0 }
struct Playback { var track: Track; var position: Double; var playing: Bool; var at: Date }

/// The app's only Spotify connection. The page asks here for its access too, because Spotify
/// replaces the refresh key at every use and two holders would sign each other out.
actor Spotify {
    static let shared = Spotify()
    enum Failure: Error, Equatable { case signin, busy(Double), status(Int) }
    private var token: Token? = Keychain.load()
    private var refreshing: Task<Token, Error>?
    var signedIn: Bool { token != nil || simulated }

    func keep(_ t: Token?) { token = t; Keychain.save(t) }
    func seed(_ t: Token) { if token == nil { keep(t) } }

    func access(force: Bool = false) async throws -> String {
        guard let t = token else { throw Failure.signin }
        if !force, t.until > Date.now.timeIntervalSince1970 * 1000 { return t.access }
        if let r = refreshing { return try await r.value.access }
        let job = Task { try await Self.renew(t) }
        refreshing = job; defer { refreshing = nil }
        do { let n = try await job.value; keep(n); return n.access }
        catch { if (error as? Failure) == .signin { keep(nil) }; throw error }
    }
    private static func renew(_ t: Token) async throws -> Token {
        var r = URLRequest(url: URL(string: "https://accounts.spotify.com/api/token")!); r.httpMethod = "POST"
        var c = URLComponents(); c.queryItems = [.init(name: "grant_type", value: "refresh_token"), .init(name: "refresh_token", value: t.refresh), .init(name: "client_id", value: t.client)]
        r.httpBody = c.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B").data(using: .utf8)
        r.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let (d, resp) = try await URLSession.shared.data(for: r), code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        let j = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] ?? [:]
        guard code == 200, let a = j["access_token"] as? String else { throw j["error"] as? String == "invalid_grant" ? Failure.signin : Failure.status(code) }
        var n = t; n.access = a; n.refresh = j["refresh_token"] as? String ?? t.refresh
        n.until = (Date.now.timeIntervalSince1970 + (j["expires_in"] as? Double ?? 3600) - 60) * 1000
        return n
    }

    private func call(_ method: String, _ path: String, retried: Bool = false) async throws -> (Data, Int) {
        var r = URLRequest(url: URL(string: "https://api.spotify.com/v1/me/player" + path)!, timeoutInterval: 12); r.httpMethod = method
        r.setValue("Bearer " + (try await access(force: retried)), forHTTPHeaderField: "Authorization")
        let (d, resp) = try await URLSession.shared.data(for: r), h = resp as? HTTPURLResponse, code = h?.statusCode ?? 0
        if code == 401, !retried { return try await call(method, path, retried: true) }
        if code == 429 { throw Failure.busy(max(Double(h?.value(forHTTPHeaderField: "Retry-After") ?? "") ?? 10, 5)) }
        guard (200..<300).contains(code) else { throw Failure.status(code) }
        return (d, code)
    }
    func now() async throws -> Playback? {
        if simulated { return Fake.now() }
        let t0 = Date.now, (d, code) = try await call("GET", "")
        guard code != 204, let j = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any], let i = j["item"] as? [String: Any] else { return nil }
        let people = (i["artists"] as? [[String: Any]] ?? []).compactMap { $0["name"] as? String }, album = i["album"] as? [String: Any]
        let show = (i["show"] as? [String: Any])?["name"] as? String ?? "", images = (album?["images"] ?? i["images"]) as? [[String: Any]] ?? []
        let small = images.last { ($0["width"] as? Int ?? 0) >= 200 } ?? images.first
        let t = Track(id: i["uri"] as? String ?? "", title: i["name"] as? String ?? "", artist: people.first ?? show, artists: people.isEmpty ? show : people.joined(separator: ", "),
                      album: album?["name"] as? String ?? "", art: small?["url"] as? String ?? "", duration: (i["duration_ms"] as? Double ?? 0) / 1000)
        return Playback(track: t, position: (j["progress_ms"] as? Double ?? 0) / 1000, playing: j["is_playing"] as? Bool ?? false, at: t0.addingTimeInterval(Date.now.timeIntervalSince(t0) / 2))
    }
    func send(_ c: Control, playing: Bool) async throws {
        if simulated { Fake.send(c); return }
        switch c {
        case .toggle: _ = try await call("PUT", playing ? "/pause" : "/play")
        case .next: _ = try await call("POST", "/next")
        case .previous: _ = try await call("POST", "/previous")
        }
    }
}

enum Keychain {
    private static let q: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "afterglow", kSecAttrAccount: "spotify"]
    static func load() -> Token? {
        var out: CFTypeRef?
        guard SecItemCopyMatching(q.merging([kSecReturnData: true]) { $1 } as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return try? JSONDecoder().decode(Token.self, from: d)
    }
    static func save(_ t: Token?) {
        SecItemDelete(q as CFDictionary)
        guard let t, let d = try? JSONEncoder().encode(t) else { return }
        // Readable while locked, or the lyrics would stop when the access runs out after an hour.
        SecItemAdd(q.merging([kSecValueData: d, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 } as CFDictionary, nil)
    }
}

/// Stand-in for Spotify in the simulator tests.
enum Fake {
    static let songs = [Track(id: "s:1", title: "Levitating", artist: "Dua Lipa", artists: "Dua Lipa", album: "Future Nostalgia", art: "https://i.scdn.co/image/ab67616d00001e028863bc11d2aa12b54f5aeb36", duration: 203),
                        Track(id: "s:2", title: "Blinding Lights", artist: "The Weeknd", artists: "The Weeknd", album: "After Hours", art: "https://i.scdn.co/image/ab67616d00001e028863bc11d2aa12b54f5aeb36", duration: 200)]
    static var index = 0, held: Double?
    static var start = ProcessInfo.processInfo.environment["SONG_START"].flatMap(Double.init).map(Date.init(timeIntervalSince1970:)) ?? Date.now.addingTimeInterval(-40)
    static func now() -> Playback { Playback(track: songs[index], position: held ?? Date.now.timeIntervalSince(start), playing: held == nil, at: .now) }
    static func send(_ c: Control) {
        switch c {
        case .toggle: if let h = held { start = .now.addingTimeInterval(-h); held = nil } else { held = Date.now.timeIntervalSince(start) }
        default: index = 1 - index; start = .now.addingTimeInterval(-30); held = nil
        }
    }
}
