import Testing
import Foundation
@testable import Manuscript

actor Script: Writer {
    var prompts = [String]()
    var answers: [String]
    init(_ answers: [String]) { self.answers = answers }
    func reply(_ prompt: String) throws -> String {
        prompts.append(prompt)
        guard !answers.isEmpty else { throw StudioError("未安排的请求") }
        return answers.removeFirst()
    }
}

@Test func runChecksAndRepairsOnce() async throws {
    var book = Book(title: "渡口", text: "上章线索")
    book.notes = "阿言不识水性"
    book.addChapter()
    book.chapter.text = "船到了。"
    book.chapter.outline = "遇险"
    let model = Script(["撞上暗礁", "浪来了。\n浪来了。", "船底传来一声闷响。"])
    let change = try await Agent.run(.extend, book: book, goal: "制造危机", writer: model)
    let calls = await model.prompts
    #expect(calls.count == 3)
    for clue in ["上章线索","阿言不识水性","船到了。","遇险","制造危机","渡口"] {
        #expect(calls.first?.contains(clue) == true)
    }
    #expect(calls[1].contains("撞上暗礁"))
    #expect(calls[2].contains("浪来了。"))
    #expect(change.steps.contains("已修订一次"))
    #expect(change.before == "船到了。")
    #expect(change.after == "船到了。\n\n船底传来一声闷响。")
    #expect(change.target == .text)
    #expect(book.chapter.text == change.before)
}

@Test func noNetworkTools() async throws {
    let book = Book(title: "灯", text: "  \"你好\"。\n\"你好\"。\n\n  灭了！  ")
    let formatted = try await Agent.run(.tidy, book: book)
    #expect(formatted.after == "“你好”。\n\n灭了！")
    #expect(formatted.steps.contains("已移除相邻重复段落"))
    #expect(formatted.steps.contains("已将半角双引号转为中文引号"))
    #expect(Agent.audit(book.chapter.text) == ["发现相邻重复段落", "包含半角双引号"])
    #expect(Agent.audit("“她说。") == ["双引号未配对"])
    #expect(Agent.audit("她说。”") == ["双引号未配对"])
    #expect(Agent.audit("《夜航") == ["书名号未配对"])
    #expect(Agent.audit("夜航》") == ["书名号未配对"])
    #expect(Agent.audit("“她说《夜航》。”").isEmpty)
    let oddQuote = Book(title: "灯", text: "\"单边引号")
    let oddTidied = try await Agent.run(.tidy, book: oddQuote)
    #expect(oddTidied.after == "\"单边引号")
    #expect(oddTidied.steps.contains("包含半角双引号"))
    let cleanBook = Book(title: "灯", text: "第一段。\n\n第二段。")
    let cleanTidied = try await Agent.run(.tidy, book: cleanBook)
    #expect(cleanTidied.after == "第一段。\n\n第二段。")
    #expect(!cleanTidied.steps.contains("已移除相邻重复段落"))
    #expect(!cleanTidied.steps.contains("已将半角双引号转为中文引号"))
    let outline = try await Agent.run(.extract, book: book)
    #expect(outline.target == .outline)
    #expect(outline.after == "1. \"你好\"。\n2. 灭了！")
    await #expect(throws: StudioError.self) { try await Agent.run(.extend, book: book) }
    await #expect(throws: StudioError.self) { try await Agent.run(.tidy, book: Book(title: "")) }
}

@Test func boundedTasks() async throws {
    let head = String(repeating: "灯", count: 1700)
    let book = Book(title: "夜", text: head + "不见了")
    let script = Script(["结尾", "他走了。"])
    let change = try await Agent.run(.rewrite, book: book, goal: "短句", writer: script)
    #expect(change.after == String((head + "不见了").dropLast(500)) + "他走了。")
    let prompts = await script.prompts
    #expect(prompts.count == 2)
    #expect(prompts[0].contains("不见了"))
    #expect(!prompts[0].contains(head))
    let outline = try await Agent.run(.plan, book: book, writer: Script(["相遇"]))
    #expect(outline.after == "相遇")
    #expect(outline.target == .outline)
    await #expect(throws: StudioError.self) {
        try await Agent.run(.extend, book: book, writer: Script(["计划", " "]))
    }
    await #expect(throws: StudioError.self) {
        try await Agent.run(.extend, book: book, writer: Script(["计划", "甲\n甲", "乙\n乙"]))
    }
}

@Test func emptyFirstDraft() async throws {
    let book = Book(title: "山")
    let change = try await Agent.run(.extend, book: book, writer: Script(["初见","相逢。"]))
    #expect(change.after == "相逢。")
}
