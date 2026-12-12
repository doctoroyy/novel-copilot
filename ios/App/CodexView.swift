import SwiftUI

struct CodexView: View {
    @Bindable var workspace: WorkspaceState
    @State private var addingCharacter = false
    @State private var addingThread = false
    @State private var charName = ""
    @State private var charRole = ""
    @State private var charTraits = ""
    @State private var threadTitle = ""
    @State private var threadDetail = ""

    private var projectBinding: Binding<NovelProject> {
        Binding(
            get: { workspace.currentProject },
            set: { workspace.currentProject = $0 }
        )
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    agentExtractBanner
                    storyBibleCard
                    charactersSection
                    threadsSection
                }
                .padding(16)
            }
            .background(Theme.canvas.ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                TopWorkspaceToolbar(workspace: workspace)
            }
            .sheet(isPresented: $addingCharacter) { addCharacterSheet }
            .sheet(isPresented: $addingThread) { addThreadSheet }
        }
    }

    private var agentExtractBanner: some View {
        Button {
            workspace.activeTab = .agent
            workspace.sendInstruction("阅读当前章节正文与现有设定，用 propose_codex_updates 自动提取或更新人物状态与未回收伏笔。")
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "sparkles")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.accent)
                    .frame(width: 34, height: 34)
                    .background(Theme.accentSoft, in: RoundedRectangle(cornerRadius: 10))
                VStack(alignment: .leading, spacing: 2) {
                    Text("让 Agent 自动同步设定集")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.primaryText)
                    Text("从正文抽取新人物、更新角色状态与伏笔，防止长篇吃书")
                        .font(.caption)
                        .foregroundStyle(Theme.secondaryText)
                }
                Spacer()
                Image(systemName: "arrow.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Theme.accent)
            }
            .padding(14)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Theme.accent.opacity(0.3), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private var storyBibleCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("故事圣经与文风", systemImage: "book.closed.fill")
                .font(.headline)
                .foregroundStyle(Theme.primaryText)

            VStack(alignment: .leading, spacing: 6) {
                Text("题材标签").font(.caption.weight(.medium)).foregroundStyle(Theme.secondaryText)
                TextField("例如：悬疑 · 孤岛怪谈", text: projectBinding.genre)
                    .font(.subheadline)
                    .padding(10)
                    .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 10))
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("核心设定（World & Premise）").font(.caption.weight(.medium)).foregroundStyle(Theme.secondaryText)
                TextField("写下世界观、核心冲突与主线目标…", text: projectBinding.bible, axis: .vertical)
                    .lineLimit(3...7)
                    .font(.subheadline)
                    .padding(10)
                    .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 10))
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("文风约束").font(.caption.weight(.medium)).foregroundStyle(Theme.secondaryText)
                TextField("例如：克制冷峻、短句推进、禁用套话…", text: projectBinding.styleGuide, axis: .vertical)
                    .lineLimit(2...4)
                    .font(.subheadline)
                    .padding(10)
                    .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 10))
            }
        }
        .padding(16)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Theme.border, lineWidth: 1))
    }

    private var charactersSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("人物档案（\(workspace.currentProject.characters.count)）", systemImage: "person.2.fill")
                    .font(.headline)
                    .foregroundStyle(Theme.primaryText)
                Spacer()
                Button {
                    charName = ""; charRole = ""; charTraits = ""
                    addingCharacter = true
                } label: {
                    Label("新增", systemImage: "plus")
                        .font(.caption.weight(.semibold))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .accessibilityIdentifier("addCharacterButton")
            }

            if workspace.currentProject.characters.isEmpty {
                Text("暂无人物。点击右上角新增，或让 Agent 从正文自动提取。")
                    .font(.caption)
                    .foregroundStyle(Theme.secondaryText)
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
            } else {
                ForEach(workspace.currentProject.characters) { card in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(card.name).font(.subheadline.weight(.bold)).foregroundStyle(Theme.primaryText)
                            Text(card.role)
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(Theme.accent)
                                .padding(.horizontal, 8).padding(.vertical, 3)
                                .background(Theme.accentSoft, in: Capsule())
                            Spacer()
                            Button(role: .destructive) {
                                var p = workspace.currentProject
                                p.characters.removeAll { $0.id == card.id }
                                workspace.currentProject = p
                                workspace.flushSave()
                            } label: {
                                Image(systemName: "trash").font(.caption).foregroundStyle(Theme.secondaryText)
                            }
                        }
                        if !card.traits.isEmpty {
                            Text(card.traits).font(.caption).foregroundStyle(Theme.secondaryText)
                        }
                        if !card.status.isEmpty {
                            Label(card.status, systemImage: "bolt.fill")
                                .font(.caption)
                                .foregroundStyle(Theme.primaryText)
                        }
                    }
                    .padding(14)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.border, lineWidth: 1))
                }
            }
        }
    }

    private var threadsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("伏笔与线索（\(workspace.currentProject.threads.count)）", systemImage: "bookmark.fill")
                    .font(.headline)
                    .foregroundStyle(Theme.primaryText)
                Spacer()
                Button {
                    threadTitle = ""; threadDetail = ""
                    addingThread = true
                } label: {
                    Label("新增", systemImage: "plus")
                        .font(.caption.weight(.semibold))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .accessibilityIdentifier("addThreadButton")
            }

            ForEach(workspace.currentProject.threads) { thread in
                HStack(alignment: .top, spacing: 10) {
                    Button {
                        var p = workspace.currentProject
                        if let i = p.threads.firstIndex(where: { $0.id == thread.id }) {
                            p.threads[i].resolved.toggle()
                            workspace.currentProject = p
                            workspace.flushSave()
                        }
                    } label: {
                        Image(systemName: thread.resolved ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(thread.resolved ? Theme.jade : Theme.amber)
                            .padding(.top, 2)
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        Text(thread.title)
                            .font(.subheadline.weight(.semibold))
                            .strikethrough(thread.resolved)
                            .foregroundStyle(thread.resolved ? Theme.secondaryText : Theme.primaryText)
                        if !thread.detail.isEmpty {
                            Text(thread.detail)
                                .font(.caption)
                                .foregroundStyle(Theme.secondaryText)
                        }
                    }
                    Spacer()
                }
                .padding(14)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.border, lineWidth: 1))
            }
        }
    }

    private var addCharacterSheet: some View {
        NavigationStack {
            Form {
                TextField("人物姓名", text: $charName)
                TextField("定位（如：主角 / 反派 / 盟友）", text: $charRole)
                TextField("性格与动机", text: $charTraits, axis: .vertical).lineLimit(2...5)
            }
            .navigationTitle("新增人物")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { addingCharacter = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        guard !charName.clean.isEmpty else { return }
                        var p = workspace.currentProject
                        p.characters.append(CharacterCard(
                            name: charName.clean,
                            role: charRole.clean.isEmpty ? "角色" : charRole.clean,
                            traits: charTraits.clean,
                            status: "初始登场"
                        ))
                        workspace.currentProject = p
                        workspace.flushSave()
                        addingCharacter = false
                    }
                    .disabled(charName.clean.isEmpty)
                }
            }
        }
    }

    private var addThreadSheet: some View {
        NavigationStack {
            Form {
                TextField("伏笔标题", text: $threadTitle)
                TextField("线索细节与预期回收方向", text: $threadDetail, axis: .vertical).lineLimit(2...5)
            }
            .navigationTitle("新增伏笔")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { addingThread = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        guard !threadTitle.clean.isEmpty else { return }
                        var p = workspace.currentProject
                        p.threads.append(PlotThread(title: threadTitle.clean, detail: threadDetail.clean))
                        workspace.currentProject = p
                        workspace.flushSave()
                        addingThread = false
                    }
                    .disabled(threadTitle.clean.isEmpty)
                }
            }
        }
    }
}
