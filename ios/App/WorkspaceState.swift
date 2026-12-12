import SwiftUI

enum MainTab: Hashable {
    case agent
    case writer
    case codex
}

@MainActor @Observable
final class WorkspaceState {
    private let store = ProjectStore(directory: URL.applicationSupportDirectory.appending(path: "NovelProjects"))
    private let configURL = URL.applicationSupportDirectory.appending(path: "provider-config.json")

    var projects = [NovelProject]()
    var selectedProjectId: UUID?
    var activeTab: MainTab = .agent
    var provider = ProviderConfig()
    var apiKey = ""

    var isRunningAgent = false
    var liveTraces = [ToolTraceStep]()
    var bannerError: String?
    var toastMessage: String?
    var showModelSettings = false
    var showBookshelf = false

    private var saveTask: Task<Void, Never>?
    private var agentTask: Task<Void, Never>?

    init() {
        loadProviderConfig()
        loadProjects()
    }

    var currentIndexInList: Int? {
        guard let id = selectedProjectId else { return projects.isEmpty ? nil : 0 }
        return projects.firstIndex(where: { $0.id == id }) ?? (projects.isEmpty ? nil : 0)
    }

    var currentProject: NovelProject {
        get {
            if let idx = currentIndexInList { return projects[idx] }
            let sample = NovelProject.sample()
            return sample
        }
        set {
            if let idx = currentIndexInList {
                projects[idx] = newValue
                scheduleSave(idx)
            }
        }
    }

    var isModelReady: Bool {
        switch provider.kind {
        case .appleOnDevice:
            return DeviceModelAdapter.limitation == nil
        case .openAICompatible:
            let isLocal = provider.baseURL.contains("127.0.0.1") || provider.baseURL.contains("localhost") || provider.baseURL.contains("192.168.")
            return !provider.baseURL.clean.isEmpty && !provider.model.clean.isEmpty && (isLocal || !apiKey.clean.isEmpty)
        case .anthropic:
            return !provider.baseURL.clean.isEmpty && !provider.model.clean.isEmpty && !apiKey.clean.isEmpty
        }
    }

    var modelBadgeTitle: String {
        if isModelReady { return provider.model }
        return "配置模型"
    }

    private func loadProjects() {
        do {
            let result = try store.loadAll()
            if result.projects.isEmpty {
                let starter = NovelProject.sample()
                projects = [starter]
                selectedProjectId = starter.id
                try? store.save(starter)
            } else {
                projects = result.projects
                selectedProjectId = result.projects.first?.id
            }
            if !result.damaged.isEmpty {
                bannerError = "部分历史文件已损坏并隔离：\(result.damaged.joined(separator: "、"))"
            }
        } catch {
            bannerError = error.localizedDescription
            let starter = NovelProject.sample()
            projects = [starter]
            selectedProjectId = starter.id
        }
    }

    private func loadProviderConfig() {
        if let data = try? Data(contentsOf: configURL),
           let decoded = try? JSONDecoder().decode(ProviderConfig.self, from: data) {
            provider = decoded
        }
        apiKey = KeychainStore.load(account: provider.presetId)
    }

    func selectPreset(_ preset: ProviderPreset) {
        provider.apply(preset)
        apiKey = KeychainStore.load(account: preset.id)
        saveProviderConfig()
    }

    func saveProviderConfig() {
        do {
            let dir = configURL.deletingLastPathComponent()
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try JSONEncoder().encode(provider).write(to: configURL, options: .atomic)
            KeychainStore.save(apiKey, account: provider.presetId)
        } catch {
            bannerError = "保存模型配置失败：\(error.localizedDescription)"
        }
    }

    func scheduleSave(_ index: Int? = nil) {
        let targetIdx = index ?? currentIndexInList
        guard let targetIdx, projects.indices.contains(targetIdx) else { return }
        saveTask?.cancel()
        saveTask = Task {
            do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
            flushSave(targetIdx)
        }
    }

    func flushSave(_ index: Int? = nil) {
        saveTask?.cancel()
        let targetIdx = index ?? currentIndexInList
        guard let targetIdx, projects.indices.contains(targetIdx) else { return }
        projects[targetIdx].updatedAt = Date()
        do {
            try store.save(projects[targetIdx])
        } catch {
            bannerError = "保存书稿失败：\(error.localizedDescription)"
        }
    }

    func createProject(title: String, genre: String) {
        let book = NovelProject(title: title, genre: genre)
        projects.insert(book, at: 0)
        selectedProjectId = book.id
        flushSave(0)
        showBookshelf = false
    }

    func selectProject(_ id: UUID) {
        flushSave()
        selectedProjectId = id
        showBookshelf = false
    }

    func deleteProject(_ project: NovelProject) {
        do {
            try store.delete(project)
            projects.removeAll { $0.id == project.id }
            if projects.isEmpty {
                let starter = NovelProject.sample()
                projects = [starter]
                selectedProjectId = starter.id
                try? store.save(starter)
            } else if selectedProjectId == project.id {
                selectedProjectId = projects.first?.id
            }
        } catch {
            bannerError = error.localizedDescription
        }
    }

    func importTextFile(_ result: Result<URL, Error>) {
        do {
            let url = try result.get()
            let accessed = url.startAccessingSecurityScopedResource()
            defer { if accessed { url.stopAccessingSecurityScopedResource() } }
            let book = try NovelProject.importing(Data(contentsOf: url), name: url.deletingPathExtension().lastPathComponent)
            projects.insert(book, at: 0)
            selectedProjectId = book.id
            flushSave(0)
            showBookshelf = false
            showToast("已导入《\(book.title)》")
        } catch {
            bannerError = error.localizedDescription
        }
    }

    func runOfflineTidy() {
        guard let idx = currentIndexInList else { return }
        let userMsg = AgentMessage(role: .user, content: "对当前章节执行离线 5 维质检与排版纠错")
        projects[idx].messages.append(userMsg)
        let result = NovelAgent.runOfflineAuditAndTidy(project: projects[idx])
        let assistantMsg = AgentMessage(role: .assistant, content: result.reply, traces: result.traces, proposal: result.proposal)
        projects[idx].messages.append(assistantMsg)
        projects[idx].currentChapter.qcReport = QualityEngine.evaluate(
            text: projects[idx].currentChapter.text, project: projects[idx], chapterIndex: projects[idx].currentIndex
        )
        flushSave(idx)
    }

    func sendInstruction(_ raw: String) {
        let instruction = raw.clean
        guard !instruction.isEmpty, let idx = currentIndexInList else { return }
        if !isModelReady {
            projects[idx].messages.append(AgentMessage(role: .user, content: instruction))
            projects[idx].messages.append(AgentMessage(
                role: .assistant,
                content: "当前还未配置可用模型。点右上角「配置模型」填入 DeepSeek / OpenAI / Claude API Key 或局域网 Ollama 地址，即可启用完整的多步工具调用写作 Agent；现在你也可以先点下方「离线质检与排版」体验本地审稿与 Diff 采纳。"
            ))
            flushSave(idx)
            showModelSettings = true
            return
        }

        let model = makeChatModel()
        projects[idx].messages.append(AgentMessage(role: .user, content: instruction))
        let snapshot = projects[idx]
        let targetId = snapshot.id
        flushSave(idx)

        isRunningAgent = true
        liveTraces = [ToolTraceStep(tool: "thinking", label: "Agent 正在规划步骤", detail: "分析指令与书稿状态", status: .running)]

        agentTask?.cancel()
        agentTask = Task {
            defer {
                isRunningAgent = false
                liveTraces = []
            }
            do {
                let result = try await NovelAgent.run(instruction: instruction, project: snapshot, model: model) { step in
                    await MainActor.run {
                        self.liveTraces.removeAll { $0.tool == "thinking" }
                        self.liveTraces.append(step)
                    }
                }
                try Task.checkCancellation()
                if let currentIdx = projects.firstIndex(where: { $0.id == targetId }) {
                    let reply = AgentMessage(
                        role: .assistant,
                        content: result.reply,
                        traces: result.traces,
                        proposal: result.proposal
                    )
                    projects[currentIdx].messages.append(reply)
                    flushSave(currentIdx)
                }
            } catch is CancellationError {
                if let currentIdx = projects.firstIndex(where: { $0.id == targetId }) {
                    projects[currentIdx].messages.append(AgentMessage(role: .assistant, content: "已停止本次任务，正文未作任何修改。"))
                    flushSave(currentIdx)
                }
            } catch {
                if let currentIdx = projects.firstIndex(where: { $0.id == targetId }) {
                    projects[currentIdx].messages.append(AgentMessage(
                        role: .assistant,
                        content: "执行中断：\(error.localizedDescription)"
                    ))
                    flushSave(currentIdx)
                }
            }
        }
    }

    func stopAgent() {
        agentTask?.cancel()
    }

    func applyProposal(_ proposal: Proposal) {
        guard let idx = currentIndexInList else { return }
        do {
            try projects[idx].apply(proposal)
            flushSave(idx)
            switch proposal.kind {
            case .chapterText: showToast("已采纳并写入章节，可随时撤销")
            case .codexUpdate: showToast("已写入设定集")
            case .outlinePlan: showToast("已更新全书章节目录")
            case .chapterOutline: showToast("已更新本章章纲")
            case .plotBranches: break
            }
        } catch {
            bannerError = error.localizedDescription
        }
    }

    func chooseBranch(_ option: PlotBranchOption) {
        sendInstruction(option.prompt)
    }

    func undoCurrentChapter() {
        guard let idx = currentIndexInList else { return }
        projects[idx].currentChapter.undoLastApply()
        projects[idx].currentChapter.qcReport = QualityEngine.evaluate(
            text: projects[idx].currentChapter.text, project: projects[idx], chapterIndex: projects[idx].currentIndex
        )
        flushSave(idx)
        showToast("已撤销上次采纳，恢复原稿")
    }

    func approveCurrentChapter() {
        guard let idx = currentIndexInList else { return }
        projects[idx].currentChapter.status = .approved
        flushSave(idx)
        showToast("本章已标记定稿")
    }

    func clearChatHistory() {
        guard let idx = currentIndexInList else { return }
        projects[idx].messages.removeAll()
        flushSave(idx)
    }

    func testConnection() async -> Result<String, StudioError> {
        guard isModelReady else {
            return .failure(StudioError("请先填写完整的接口地址、模型名称与 API Key。"))
        }
        let start = Date()
        do {
            let model = makeChatModel()
            let resp = try await model.complete(
                messages: [LLMMessage(role: .user, content: "回复 OK 两个字母即可")],
                tools: []
            )
            let ms = Int(Date().timeIntervalSince(start) * 1000)
            return .success("连接成功（\(ms) ms）：\(resp.text.prefix(24))")
        } catch let err as StudioError {
            return .failure(err)
        } catch {
            return .failure(StudioError(error.localizedDescription))
        }
    }

    private func makeChatModel() -> ChatModel {
        let transport = URLSessionTransport()
        switch provider.kind {
        case .openAICompatible:
            return OpenAICompatibleClient(baseURL: provider.baseURL, apiKey: apiKey, model: provider.model, transport: transport)
        case .anthropic:
            return AnthropicClient(baseURL: provider.baseURL, apiKey: apiKey, model: provider.model, transport: transport)
        case .appleOnDevice:
            return DeviceModelAdapter()
        }
    }

    func showToast(_ message: String) {
        toastMessage = message
        Task {
            try? await Task.sleep(for: .seconds(2.2))
            if toastMessage == message { toastMessage = nil }
        }
    }
}
