import XCTest

final class StudioTests: XCTestCase {
    private func snap(_ name: String) {
        let att = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        att.name = name
        att.lifetime = .keepAlways
        add(att)
    }

    @MainActor func testModernAgentWorkspace() {
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()

        // 1. Agent Home Hub
        XCTAssertTrue(app.buttons["quickOfflineTidy"].waitForExistence(timeout: 8))
        snap("01-agent-hub")

        // 2. Run offline QC & tidy -> verify tool trace & diff proposal card
        app.buttons["quickOfflineTidy"].tap()
        XCTAssertTrue(app.otherElements["proposalCard"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.otherElements["proposalDiffList"].waitForExistence(timeout: 4))
        snap("02-agent-proposal-diff")

        // 3. Accept proposal and switch to Writer tab
        app.buttons["applyProposalButton"].tap()
        app.tabBars.buttons["写作"].tap()
        let editor = app.textViews["manuscriptEditor"]
        XCTAssertTrue(editor.waitForExistence(timeout: 4))
        let updatedText = editor.value as? String ?? ""
        XCTAssertTrue(updatedText.contains("“你还记得那座灯塔吗？”"))
        snap("03-writer")

        // 4. Open QC sheet & verify undo after restart
        app.buttons["qcBadgeButton"].tap()
        XCTAssertTrue(app.buttons["批准定稿"].waitForExistence(timeout: 4))
        snap("04-qc-sheet")
        app.buttons["关闭"].tap()

        app.terminate()
        app.launch()
        app.tabBars.buttons["写作"].tap()
        XCTAssertTrue(app.buttons["undoApplyButton"].waitForExistence(timeout: 5))
        app.buttons["undoApplyButton"].tap()

        // 5. Inspect Codex tab
        app.tabBars.buttons["设定集"].tap()
        XCTAssertTrue(app.buttons["addCharacterButton"].waitForExistence(timeout: 4))
        snap("05-codex")

        // 6. Inspect BYOK Model Settings
        app.buttons["modelSettingsButton"].tap()
        XCTAssertTrue(app.buttons["完成"].waitForExistence(timeout: 4))
        snap("06-model-settings")
        app.buttons["完成"].tap()
    }
}
