import XCTest

final class StudioTests: XCTestCase {
    private func snap(_ name: String) {
        let att = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        att.name = name
        att.lifetime = .keepAlways
        add(att)
    }

    @MainActor func testOfflineStudio() {
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()

        let sample = app.buttons["sample"]
        XCTAssertTrue(sample.waitForExistence(timeout: 8))
        snap("01-library")
        sample.tap()

        let manuscript = app.textViews["manuscript"]
        XCTAssertTrue(manuscript.waitForExistence(timeout: 5))
        snap("02-editor")
        let original = manuscript.value as? String

        app.buttons["assistant"].tap()
        XCTAssertTrue(app.otherElements["contextBar"].waitForExistence(timeout: 4))
        snap("03-assistant")
        app.buttons["整理排版"].tap()

        XCTAssertTrue(app.otherElements["proposalDiff"].waitForExistence(timeout: 4))
        snap("04-review-diff")
        XCTAssertTrue(app.buttons["acceptProposal"].waitForExistence(timeout: 4))
        app.buttons["acceptProposal"].tap()

        let updated = manuscript.value as? String
        XCTAssertNotEqual(updated, original)
        XCTAssertTrue(updated?.contains("“你还记得那座灯塔吗？”") == true)

        app.terminate()
        app.launch()
        snap("05-library-populated")
        app.buttons["resume"].tap()

        XCTAssertTrue(app.buttons["undoProposal"].waitForExistence(timeout: 4))
        app.buttons["undoProposal"].tap()
        XCTAssertEqual(manuscript.value as? String, original)

        app.buttons["chapters"].tap()
        app.buttons["新建章节"].tap()
        XCTAssertTrue(app.textFields["chapterTitle"].waitForExistence(timeout: 3))
        XCTAssertEqual(app.textFields["chapterTitle"].value as? String, "第 2 章")

        app.buttons["chapters"].tap()
        snap("06-chapters")
        let secondChapter = app.buttons.matching(NSPredicate(format: "label CONTAINS '第 2 章'")).firstMatch
        XCTAssertTrue(secondChapter.waitForExistence(timeout: 4))
        secondChapter.swipeLeft()
        let deleteButton = app.buttons["删除"]
        XCTAssertTrue(deleteButton.waitForExistence(timeout: 3))
        deleteButton.tap()
        app.buttons["完成"].tap()
        XCTAssertEqual(app.textFields["chapterTitle"].value as? String, "第一章  渡口")
    }
}
