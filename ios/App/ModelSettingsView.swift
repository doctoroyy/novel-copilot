import SwiftUI

struct ModelSettingsView: View {
    @Bindable var workspace: WorkspaceState
    @State private var testing = false
    @State private var testStatus: String?
    @State private var testSuccess = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section("选择模型服务商（本机直连 · 无需账号）") {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 10) {
                            ForEach(ProviderPreset.all) { preset in
                                let selected = workspace.provider.presetId == preset.id
                                Button {
                                    workspace.selectPreset(preset)
                                    testStatus = nil
                                } label: {
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(preset.name)
                                            .font(.subheadline.weight(.semibold))
                                            .foregroundStyle(selected ? .white : Theme.primaryText)
                                        Text(preset.subtitle)
                                            .font(.caption2)
                                            .foregroundStyle(selected ? .white.opacity(0.85) : Theme.secondaryText)
                                            .lineLimit(1)
                                    }
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 10)
                                    .frame(width: 156, alignment: .leading)
                                    .background(selected ? Theme.accent : Theme.canvas, in: RoundedRectangle(cornerRadius: 12))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 12)
                                            .stroke(selected ? Theme.accent : Theme.border, lineWidth: 1)
                                    )
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                    .listRowInsets(EdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12))
                }

                if workspace.provider.kind == .appleOnDevice {
                    Section("Apple 端侧模型状态") {
                        Label(
                            DeviceModelAdapter.limitation ?? "中文 Apple 端侧模型已就绪，可完全离线生成。",
                            systemImage: DeviceModelAdapter.limitation == nil ? "checkmark.circle.fill" : "exclamationmark.triangle"
                        )
                        .foregroundStyle(DeviceModelAdapter.limitation == nil ? Theme.jade : Theme.amber)
                    }
                } else {
                    Section("接口配置（API Key 仅加密保存在本机 Keychain）") {
                        Picker("协议类型", selection: $workspace.provider.kind) {
                            Text("OpenAI 兼容").tag(ProviderKind.openAICompatible)
                            Text("Anthropic").tag(ProviderKind.anthropic)
                        }
                        TextField("Base URL", text: $workspace.provider.baseURL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.URL)
                        TextField("模型名称（如 deepseek-chat / gpt-4.1）", text: $workspace.provider.model)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        SecureField("API Key（本地 Ollama 可留空）", text: $workspace.apiKey)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }

                    Section {
                        Button {
                            workspace.saveProviderConfig()
                            testing = true
                            testStatus = nil
                            Task {
                                let res = await workspace.testConnection()
                                testing = false
                                switch res {
                                case .success(let msg):
                                    testSuccess = true
                                    testStatus = msg
                                case .failure(let err):
                                    testSuccess = false
                                    testStatus = err.localizedDescription
                                }
                            }
                        } label: {
                            HStack {
                                if testing { ProgressView().controlSize(.small) }
                                Text(testing ? "正在测试连接…" : "保存并测试连通性")
                            }
                        }
                        .disabled(testing)

                        if let testStatus {
                            Text(testStatus)
                                .font(.caption)
                                .foregroundStyle(testSuccess ? Theme.jade : Theme.coral)
                        }
                    }
                }

                Section("隐私与本地优先说明") {
                    Text("Novel Copilot 无需注册登录，所有书稿、人物设定、伏笔与 Agent 对话均保存在手机本机目录中。")
                        .font(.caption).foregroundStyle(Theme.secondaryText)
                    Text("配置自带 API Key 或局域网 Ollama 后，请求由手机直接发往你指定的模型接口，不经过任何开发者服务器中转。")
                        .font(.caption).foregroundStyle(Theme.secondaryText)
                }
            }
            .navigationTitle("模型与隐私")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") {
                        workspace.saveProviderConfig()
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
        }
    }
}

struct BookshelfSheet: View {
    @Bindable var workspace: WorkspaceState
    @State private var creating = false
    @State private var newTitle = ""
    @State private var newGenre = "悬疑奇幻"
    @State private var importing = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Button {
                        newTitle = ""
                        creating = true
                    } label: {
                        Label("新建作品", systemImage: "plus.circle.fill")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(Theme.accent)
                    }
                    Button {
                        importing = true
                    } label: {
                        Label("导入 UTF-8 文本", systemImage: "square.and.arrow.down")
                            .foregroundStyle(Theme.primaryText)
                    }
                }

                Section("本机作品（\(workspace.projects.count)）") {
                    ForEach(workspace.projects) { book in
                        let selected = book.id == workspace.currentProject.id
                        Button {
                            workspace.selectProject(book.id)
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(book.title)
                                        .font(.body.weight(selected ? .semibold : .regular))
                                        .foregroundStyle(Theme.primaryText)
                                    Text("\(book.genre) · \(book.chapters.count) 章 · \(book.totalWordCount) 字")
                                        .font(.caption)
                                        .foregroundStyle(Theme.secondaryText)
                                }
                                Spacer()
                                if selected {
                                    Image(systemName: "checkmark")
                                        .foregroundStyle(Theme.accent)
                                        .fontWeight(.bold)
                                }
                            }
                        }
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                            Button("删除", role: .destructive) {
                                workspace.deleteProject(book)
                            }
                        }
                    }
                }
            }
            .navigationTitle("本机书架")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("关闭") { dismiss() }
                }
            }
            .alert("新建作品", isPresented: $creating) {
                TextField("作品名称", text: $newTitle)
                TextField("题材（如 悬疑/都市/玄幻）", text: $newGenre)
                Button("创建") {
                    workspace.createProject(title: newTitle, genre: newGenre.clean.isEmpty ? "原创" : newGenre.clean)
                }
                Button("取消", role: .cancel) {}
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.plainText]) { result in
                workspace.importTextFile(result)
            }
        }
    }
}
