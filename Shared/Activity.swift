import ActivityKit
import AppIntents
import SwiftUI

/// Everything the lock screen card shows. iOS caps this at 4 KB, so the cover travels as a tiny JPEG.
struct LyricsActivity: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var title = "Afterglow", artist = ""
        var line = "Play something in Spotify", next = ""
        var playing = false
        var start = Date.now, end = Date.now.addingTimeInterval(1)
        var paused = 0.0                    // 0...1, where the song stopped
        var c1: [Double] = [0.62, 0.45, 1], c2: [Double] = [1, 0.42, 0.62]
        var art: Data?
        var style = 0                       // cover, vinyl, waves
        var beat = 0                        // goes up with every line; drives the movement
    }
}

enum Control: String, AppEnum {
    case previous, toggle, next
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "Control" }
    static var caseDisplayRepresentations: [Control: DisplayRepresentation] { [.previous: "Previous", .toggle: "Play or pause", .next: "Next"] }
}

/// A lock screen button. iOS runs it inside the app, which fills in `handler`.
struct ControlIntent: LiveActivityIntent {
    static var title: LocalizedStringResource { "Control Spotify" }
    static var isDiscoverable: Bool { false }
    static var handler: (@MainActor (Control) async -> Void)?
    @Parameter(title: "Control") var control: Control
    init() {}
    init(_ c: Control) { control = c }
    func perform() async throws -> some IntentResult { await Self.handler?(control); return .result() }
}
