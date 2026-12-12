import Testing
import Foundation
@testable import Manuscript

private actor ScriptedModel: ChatModel {
    var received = [[LLMMessage]]()
    var replies: [ModelResponse]
    init(_ replies: [ModelResponse]) { self.replies = replies }

    func complete(messages: [LLMMessage], tools: [ToolSpec]) async throws -> ModelResponse {
        received.append(messages)
        guard !replies.isEmpty else { throw StudioError("没有预设响应") }
        return replies.removeFirst()
    }
}

private struct MockTransport: HTTPTransport {
    let status: Int
    let body: Data
    func send(_ request: URLRequest) async throws -> (Data, Int) { (body, status) }
}

@Test func projectStoreAndChapterLifecycle() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = ProjectStore(directory: dir)
    #expect(try store.loadAll().projects.isEmpty)

    var project = NovelProject(title: "  夜航  ", text: "海雾涌起。")
    #expect(project.title == "夜航")
    let firstId = project.currentChapter.id
    let keepOnly = project.removeChapter(firstId)
    #expect(!keepOnly)

    project.addChapter(title: "  第 2 章  ", outline: "遇险")
    let secondId = project.currentChapter.id
    project.currentChapter.text = "灯塔灭了。"
    #expect(project.totalWordCount == 10)
    #expect(project.exportedManuscript.contains("灯塔灭了。"))

    try store.save(project)
    let loaded = try store.loadAll()
    #expect(loaded.projects == [project])

    let broken = dir.appendingPathComponent("broken.json")
    try Data("bad".utf8).write(to: broken)
    let mismatch = dir.appendingPathComponent("\(UUID().uuidString).json")
    try JSONEncoder().encode(project).write(to: mismatch)
    let afterDamage = try store.loadAll()
    #expect(Set(afterDamage.damaged) == Set(["broken.json", mismatch.lastPathComponent]))
    #expect(afterDamage.projects.count == 1)

    project.selectChapter(firstId)
    #expect(project.currentChapter.id == firstId)
    let removedSecond = project.removeChapter(secondId)
    #expect(removedSecond)
    #expect(project.chapters.count == 1)

    let imported = try NovelProject.importing(Data("正文内容".utf8), name: "导入书")
    #expect(imported.title == "导入书")
    #expect(throws: StudioError.self) { try NovelProject.importing(Data("  ".utf8), name: "空") }

    try store.delete(project)
    #expect(try store.loadAll().projects.isEmpty)
}

@Test func proposalApplyUndoAndDiff() throws {
    var project = NovelProject.sample()
    let original = project.currentChapter.text
    let textProp = Proposal(
        kind: .chapterText,
        title: "修复引号",
        summary: "规范中文引号",
        chapterIndex: 0,
        beforeText: original,
        afterText: "船靠岸时，雾还没有散。\n\n“你还记得那座灯塔吗？”摆渡人问。"
    )
    let diff = textProp.diff
    #expect(diff.contains { $0.kind == .removed })
    #expect(diff.contains { $0.kind == .added })

    project.messages.append(AgentMessage(role: .assistant, content: "ok", proposal: textProp))
    try project.apply(textProp)
    #expect(project.currentChapter.text == textProp.afterText)
    #expect(project.currentChapter.canUndo)
    #expect(project.messages.first?.proposal?.applied == true)

    project.currentChapter.undoLastApply()
    #expect(project.currentChapter.text == original)
    #expect(!project.currentChapter.canUndo)

    let codexProp = Proposal(
        kind: .codexUpdate,
        title: "更新设定",
        summary: "新增角色与伏笔",
        characters: [
            CharacterCard(name: "林遥", role: "主角", traits: "冷静", status: "拆开了信"),
            CharacterCard(name: "陈医生", role: "岛医", traits: "神秘", status: "失踪三天")
        ],
        threads: [
            PlotThread(title: "失踪的病历", detail: "诊所抽屉被撬开")
        ]
    )
    try project.apply(codexProp)
    #expect(project.characters.count == 3)
    #expect(project.threads.count == 3)

    let outlineProp = Proposal(
        kind: .outlinePlan,
        title: "两章规划",
        summary: "展开后续",
        chapters: [
            ChapterDraftPlan(title: "第 1 章  渡口", outline: "新章纲一"),
            ChapterDraftPlan(title: "第 2 章  灯塔", outline: "登上废弃灯塔")
        ]
    )
    try project.apply(outlineProp)
    #expect(project.chapters.count == 2)
    #expect(project.chapters[1].title == "第 2 章  灯塔")
}

@Test func qualityEngineScoresAndTidies() {
    let project = NovelProject.sample()
    let badText = "她不禁微微一笑，空气仿佛凝固。\n她不禁微微一笑，空气仿佛凝固。\n\"真的吗？\""
    let badReport = QualityEngine.evaluate(text: badText, project: project, chapterIndex: 0)
    #expect(badReport.totalScore < QualityEngine.passThreshold)
    #expect(!badReport.suggestions.isEmpty)

    let goodText = """
    林遥攥紧那封明日邮戳的信，指节泛白。

    “灯塔十年前不是自己熄的。”老周压低声音，铁钩敲在船舷上发出闷响，“昨夜有人在塔顶又点了一盏灯。”

    她猛地抬头望向北岸——浓雾深处，果然亮起一点幽红的光？
    """
    let goodReport = QualityEngine.evaluate(text: goodText, project: project, chapterIndex: 0)
    #expect(goodReport.totalScore >= QualityEngine.passThreshold)

    let tidied = QualityEngine.tidyLocally("  \"你好\"\n\"你好\"\n第二段  ")
    #expect(tidied.text == "“你好”\n\n第二段")
    #expect(tidied.notes.contains("已移除相邻重复段落"))
    #expect(tidied.notes.contains("已将半角双引号转为中文引号"))

    let clean = QualityEngine.tidyLocally("甲。\n\n乙。")
    #expect(clean.text == "甲。\n\n乙。")
    #expect(!clean.notes.contains("已移除相邻重复段落"))
}

@Test func openAIAndAnthropicProtocolEncodingAndDecoding() async throws {
    #expect(OpenAICompatibleClient.endpointURL(base: "https://api.deepseek.com/v1/") == "https://api.deepseek.com/v1/chat/completions")
    #expect(OpenAICompatibleClient.endpointURL(base: "https://x.com/chat/completions") == "https://x.com/chat/completions")
    #expect(AnthropicClient.endpointURL(base: "https://api.anthropic.com") == "https://api.anthropic.com/v1/messages")
    #expect(AnthropicClient.endpointURL(base: "https://api.anthropic.com/v1") == "https://api.anthropic.com/v1/messages")

    let oaiBody = #"{"choices":[{"message":{"content":"先查设定","tool_calls":[{"id":"c1","type":"function","function":{"name":"read_story_vault","arguments":"{}"}}]}}]}"#
    let oai = OpenAICompatibleClient(baseURL: "https://api.openai.com/v1", apiKey: "sk-test", model: "gpt-4.1",
                                     transport: MockTransport(status: 200, body: Data(oaiBody.utf8)))
    let oaiResp = try await oai.complete(messages: [LLMMessage(role: .user, content: "续写")], tools: AgentTools.all)
    #expect(oaiResp.text == "先查设定")
    #expect(oaiResp.toolCalls.first?.name == "read_story_vault")

    let oaiErr = OpenAICompatibleClient(baseURL: "https://api.openai.com/v1", apiKey: "sk-bad", model: "gpt-4.1",
                                        transport: MockTransport(status: 401, body: Data(#"{"error":{"message":"invalid key"}}"#.utf8)))
    await #expect(throws: StudioError.self) {
        _ = try await oaiErr.complete(messages: [LLMMessage(role: .user, content: "hi")], tools: [])
    }

    let antBody = #"{"content":[{"type":"text","text":"好的"},{"type":"tool_use","id":"tu1","name":"read_chapter","input":{"chapter_number":1}}]}"#
    let ant = AnthropicClient(baseURL: "https://api.anthropic.com", apiKey: "sk-ant", model: "claude-sonnet",
                              transport: MockTransport(status: 200, body: Data(antBody.utf8)))
    let antResp = try await ant.complete(messages: [
        LLMMessage(role: .system, content: "sys"),
        LLMMessage(role: .user, content: "读第一章"),
        LLMMessage(role: .assistant, content: "", toolCalls: [ToolCall(id: "tu1", name: "read_chapter", argumentsJSON: #"{"chapter_number":1}"#)]),
        LLMMessage(role: .tool, content: "ok", toolCallId: "tu1", toolName: "read_chapter")
    ], tools: AgentTools.all)
    #expect(antResp.text == "好的")
    #expect(antResp.toolCalls.first?.name == "read_chapter")
}

@Test func novelAgentToolLoopSelfRepairsLowScoreDraft() async throws {
    let project = NovelProject.sample()
    let badDraft = "她不禁微微一笑，空气仿佛凝固。\n她不禁微微一笑，空气仿佛凝固。"
    let repairedDraft = """
    林遥攥紧那封明日邮戳的信，没有抬头。

    “十年前北岸灯塔灭的那晚，你在哪儿？”老周盯着她问，铁钩敲在湿木板上。

    雾气忽然散开一线，远处熄灭十年的灯塔顶层，亮起了一点红光？
    """
    let prop1Args = String(data: try JSONSerialization.data(withJSONObject: [
        "title": "续写渡口", "summary": "初稿", "chapter_number": 1, "chapter_text": badDraft
    ]), encoding: .utf8)!
    let prop2Args = String(data: try JSONSerialization.data(withJSONObject: [
        "title": "续写渡口（自愈版）", "summary": "去除AI套话并强化灯塔钩子", "chapter_number": 1, "chapter_text": repairedDraft
    ]), encoding: .utf8)!

    let model = ScriptedModel([
        ModelResponse(text: "", toolCalls: [
            ToolCall(id: "t1", name: "read_story_vault", argumentsJSON: "{}"),
            ToolCall(id: "t2", name: "read_chapter", argumentsJSON: #"{"chapter_number":1}"#)
        ]),
        ModelResponse(text: "", toolCalls: [
            ToolCall(id: "t3", name: "propose_chapter", argumentsJSON: prop1Args)
        ]),
        ModelResponse(text: "", toolCalls: [
            ToolCall(id: "t4", name: "propose_chapter", argumentsJSON: prop2Args)
        ]),
        ModelResponse(text: "已根据人物设定完成续写，并针对初稿问题自愈修订。", toolCalls: [])
    ])

    let result = try await NovelAgent.run(instruction: "接着写一段悬念", project: project, model: model)
    #expect(result.traces.count == 4)
    #expect(result.traces[0].tool == "read_story_vault")
    #expect(result.traces[2].detail.contains("触发自动自愈"))
    #expect(result.proposal?.afterText == repairedDraft)
    #expect((result.proposal?.beforeQC ?? 100) < QualityEngine.passThreshold)
    #expect((result.proposal?.afterQC ?? 0) >= QualityEngine.passThreshold)
}

@Test func offlineAuditAndBranchToolsWork() {
    let project = NovelProject.sample()
    let offline = NovelAgent.runOfflineAuditAndTidy(project: project)
    #expect(offline.proposal != nil)
    #expect(offline.proposal?.afterText.contains("“你还记得那座灯塔吗？”") == true)

    let branchArgs = #"{"title":"下一步走向","summary":"发现信件后","options":[{"title":"当场拆信","tension":"高悬念","consequence":"触发老周反击","prompt":"让林遥当场拆信"}]}"#
    let branchOut = AgentTools.execute(call: ToolCall(id: "b1", name: "propose_plot_branches", argumentsJSON: branchArgs), project: project)
    #expect(branchOut.proposal?.kind == .plotBranches)
    #expect(branchOut.proposal?.branches.count == 1)

    let searchOut = AgentTools.execute(call: ToolCall(id: "s1", name: "search_codex", argumentsJSON: #"{"query":"灯塔"}"#), project: project)
    #expect(searchOut.content.contains("灯塔"))
    let emptySearch = AgentTools.execute(call: ToolCall(id: "s2", name: "search_codex", argumentsJSON: #"{"query":""}"#), project: project)
    #expect(emptySearch.content.contains("空"))

    let qcOut = AgentTools.execute(call: ToolCall(id: "q1", name: "run_qc", argumentsJSON: "{}"), project: project)
    #expect(qcOut.qcScore != nil)

    let codexArgs = #"{"title":"开书设定","summary":"新增人物与两章大纲","characters":[{"name":"陈医生","role":"岛医","traits":"沉默","status":"失踪"}],"threads":[{"title":"旧日志","detail":"记录十年前风暴"}],"chapters":[{"title":"第 1 章","outline":"上岛"}]}"#
    let codexOut = AgentTools.execute(call: ToolCall(id: "c1", name: "propose_codex_updates", argumentsJSON: codexArgs), project: project)
    #expect(codexOut.proposal?.characters.count == 1)
    #expect(codexOut.proposal?.threads.count == 1)
    #expect(codexOut.proposal?.chapters.count == 1)

    let outlineOnly = AgentTools.execute(call: ToolCall(id: "c2", name: "propose_codex_updates", argumentsJSON: #"{"chapters":[{"title":"第 1 章","outline":"序幕"}]}"#), project: project)
    #expect(outlineOnly.proposal?.kind == .outlinePlan)

    let missingChapter = AgentTools.execute(call: ToolCall(id: "r99", name: "read_chapter", argumentsJSON: #"{"chapter_number":99}"#), project: project)
    #expect(missingChapter.content.contains("不存在"))

    let unknownTool = AgentTools.execute(call: ToolCall(id: "u1", name: "noop", argumentsJSON: "{}"), project: project)
    #expect(unknownTool.content.contains("未知工具"))

    var cfg = ProviderConfig()
    cfg.apply(ProviderPreset.all[2])
    #expect(cfg.kind == .anthropic)
}
