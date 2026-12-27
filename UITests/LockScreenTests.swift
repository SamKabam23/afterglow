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
        let start = Date.now.timeIntervalSince1970 - 5, app = open(style: 0, start: start)
        lock()
        let allow = board.buttons["Allow"]; if allow.waitForExistence(timeout: 15) { print("CARD allow tapped"); allow.tap(); sleep(2) }
        func film(_ name: String, _ n: Int) { for k in 0..<n where k % 1 == 0 { shot(String(format: "%@%02d-%03d", name, k, Int((Date.now.timeIntervalSince1970 - start) * 10))); usleep(900_000) } }
        func press(_ label: String) { let b = board.buttons[label]; print(String(format: "CARD press %@ at %.1f exists=%d", label, Date.now.timeIntervalSince1970 - start, b.exists ? 1 : 0)); if b.exists { b.tap() }; print(String(format: "CARD pressed at %.1f", Date.now.timeIntervalSince1970 - start)) }
        film("a", 10); press("Pause"); film("b", 8); press(board.buttons["Play"].exists ? "Play" : "Pause"); film("c", 6); press("Next song"); film("d", 10)
        XCTAssertTrue(card(has: "Blinding Lights", within: 20), "skip did not reach the card")
        app.terminate()
    }
    /// The other two displays, and the start of the song before anyone sings.
    @MainActor func testDisplays() throws {
        for (style, name) in [(1, "vinyl"), (2, "waves")] {
            let app = open(style: style, start: Date.now.timeIntervalSince1970 - 60)
            lock()
            let allow = board.buttons["Allow"]; if allow.waitForExistence(timeout: 4) { allow.tap(); sleep(2) }
            for k in 0..<4 { shot("\(name)\(k)"); sleep(1) }
            XCTAssertTrue(card(has: "Levitating", within: 10), "no card with \(name)")
            app.terminate()
        }
    }
}
