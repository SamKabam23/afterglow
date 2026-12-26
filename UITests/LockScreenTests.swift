import XCTest

final class LockScreenTests: XCTestCase {
    let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    func shot(_ name: String) { let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); a.name = name; a.lifetime = .keepAlways; add(a) }
    func card(has text: String, within s: TimeInterval) -> Bool {
        board.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch.waitForExistence(timeout: s)
    }
    @MainActor func open(style: Int, start: Double) -> XCUIApplication {
        let app = XCUIApplication(); app.launchArguments = ["-simulate", "-display", "\(style)"]
        app.launchEnvironment["SONG_START"] = "\(start)"; app.launch()
        let ask = board.buttons["Allow While Using App"]; if ask.waitForExistence(timeout: 5) { ask.tap() }
        sleep(3); return app
    }
    func lock() { XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton")); sleep(2); XCUIDevice.shared.press(.home); sleep(1) }

    @MainActor func testLockScreen() throws {
        let start = Date.now.timeIntervalSince1970 - 40, app = open(style: 0, start: start)
        lock()
        let allow = board.buttons["Allow"]; if allow.waitForExistence(timeout: 15) { print("CARD allow tapped"); allow.tap(); sleep(2) }
        shot("locked")
        // What the card says, against the song's clock, for 45 seconds.
        let lines = ["We can go wherever", "ever too far", "Glitter in the sky", "Shining just", "like we're forever", "But whatever", "You want me", "My sugarboo", "The Milky Way", "Yeah, yeah", "I got you, moonlight", "I need you all night", "You, moonlight"]
        var last = ""; let end = Date.now.addingTimeInterval(45)
        while Date.now < end {
            let at = Date.now.timeIntervalSince1970 - start
            let labels = board.staticTexts.allElementsBoundByIndex.compactMap { $0.exists ? $0.label : nil }.filter { l in lines.contains { l.contains($0) } }
            let now = labels.joined(separator: " | "); if now != last { print(String(format: "CARD %.1f ", at) + now); last = now }
        }
        let pause = board.buttons["Pause"]; XCTAssertTrue(pause.exists, "no pause button"); pause.tap()
        XCTAssertTrue(board.buttons["Play"].waitForExistence(timeout: 6), "pause did not reach the card"); shot("paused")
        board.buttons["Play"].tap(); XCTAssertTrue(board.buttons["Pause"].waitForExistence(timeout: 6), "play did not reach the card")
        board.buttons["Next song"].tap()
        XCTAssertTrue(card(has: "Blinding Lights", within: 10), "skip did not reach the card"); sleep(6); shot("skipped")
        app.terminate()
    }
}
