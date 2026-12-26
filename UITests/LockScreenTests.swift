import XCTest

final class LockScreenTests: XCTestCase {
    func shot(_ name: String) { let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); a.name = name; a.lifetime = .keepAlways; add(a) }
    func press(_ s: String) { XCUIDevice.shared.perform(NSSelectorFromString(s)) }
    @MainActor func testLockScreen() throws {
        for style in 0...2 {
            let app = XCUIApplication(); app.launchArguments = ["-simulate", "-display", "\(style)"]; app.launch()
            let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
            for label in ["Allow While Using App", "Allow"] { let b = board.buttons[label]; if b.waitForExistence(timeout: 4) { b.tap() } }
            sleep(5); if style == 0 { shot("app") }
            press("pressLockButton"); sleep(2); XCUIDevice.shared.press(.home); sleep(2)
            for label in ["Always Allow", "Allow"] where board.buttons[label].exists { board.buttons[label].tap() }
            shot("lock\(style)-a"); sleep(9); shot("lock\(style)-b")
            if style == 0 {
                sleep(30); shot("lock0-after-40s")
                let next = board.buttons["Next song"]; XCTAssertTrue(next.waitForExistence(timeout: 3), "no lock screen buttons")
                next.tap(); sleep(5); shot("lock0-skipped")
                XCTAssertTrue(board.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Blinding Lights'")).firstMatch.waitForExistence(timeout: 5), "skip did not reach the card")
            }
            XCUIDevice.shared.press(.home); sleep(1); app.terminate()
        }
    }
}
