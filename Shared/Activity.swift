import ActivityKit
import AppIntents
import os

/// One lyric line, in seconds from the start of the song.
struct Sung: Codable, Hashable { var text: String, from: Double, to: Double }

/// Everything the lock screen card shows. iOS caps this at 4 KB, so the cover travels as a tiny JPEG.
/// iOS also holds back frequent updates. So the card gets three lines at a time with their timing, and lights them
/// up by itself.
struct LyricsActivity: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var title = "Afterglow", artist = ""
        var message = "Play something in Spotify"        // shown when there are no lines
        var lines: [Sung] = []
        var playing = false
        var start = Date.now, length = 1.0
        var paused = 0.0                                 // seconds into the song, when not playing
        var c1: [Double] = [0.62, 0.45, 1], c2: [Double] = [1, 0.42, 0.62]
        var art: Data?
        var style = 0                                    // cover, vinyl, waves
        var beat = 0                                     // goes up with every change; drives the movement
    }
}

enum Control: String, CaseIterable {
    case previous, toggle, next
    var signal: CFNotificationName { CFNotificationName("app.afterglow.lyrics.\(rawValue)" as CFString) }
}

/// A lock screen button. iOS should run it inside the app, which fills in `handler`; when it runs it
/// in the widget's own process instead, a system signal carries the press to the app.
struct ControlIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Control Spotify"
    static let isDiscoverable = false
    nonisolated(unsafe) static var handler: (@MainActor (Control) async -> Void)?
    @Parameter(title: "Action") var action: String
    init() {}
    init(_ c: Control) { action = c.rawValue }
    func perform() async throws -> some IntentResult {
        Logger(subsystem: "app.afterglow", category: "button").notice("AGBUTTON \(action, privacy: .public) inApp=\(Self.handler != nil)")
        guard let c = Control(rawValue: action) else { return .result() }
        if let h = Self.handler { await h(c) }
        else { CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), c.signal, nil, nil, true) }
        return .result()
    }
}
