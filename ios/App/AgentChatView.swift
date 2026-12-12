import SwiftUI

struct AgentChatView: View {
    @Bindable var workspace: WorkspaceState
    @State private var input = ""
    @FocusState private var inputFocused: Bool

    private var project: NovelProject { workspace.currentProject }
    private var chapter: Chapter { project.currentChapter }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                contextStrip
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            if project.messages.isEmpty && !workspace.isRunningAgent {
                                starterHub
                            } else {
                                ForEach(project.messages) { msg in
                                    MessageRow(message: msg, workspace: workspace)
                                        .id(msg.id)
                                }
                            }
                            if workspace.isRunningAgent {
                                LiveTraceCard(steps: workspace.liveTraces)
                                    .id("live-trace")
                            }
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 14)
                        .padding(.bottom, 24)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .onChange(of: project.messages.count) {
                        if let last = project.messages.last?.id {
                            withAnimation { proxy.scrollTo(last, anchor: .bottom) }
                        }
                    }
                    .onChange(of: workspace.liveTraces.count) {
                        withAnimation { proxy.scrollTo("live-trace", anchor: .bottom) }
                    }
                }
                composerBar
            }
            .background(Theme.canvas.ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                TopWorkspaceToolbar(workspace: workspace)
            }
        }
    }

    private var contextStrip: some View {
        let openThreads = project.threads.filter { !$0.resolved }.count
        let score = chapter.qcReport?.totalScore
        return HStack(spacing: 8) {
            Button { workspace.activeTab = .writer } label: {
                HStack(spacing: 5) {
                    Image(systemName: "doc.text").font(.caption2)
                    Text(chapter.title).lineLimit(1)
                }
                .font(.caption.weight(.medium))
                .foregroundStyle(Theme.primaryText)
                .padding(.horizontal, 10).padding(.vertical, 5)
                .background(Theme.surface, in: Capsule())
                .overlay(Capsule().stroke(Theme.border, lineWidth: 1))
            }

            Button { workspace.activeTab = .codex } label: {
                HStack(spacing: 5) {
                    Image(systemName: "person.2").font(.caption2)
                    Text("\(project.characters.count) 人物 · \(openThreads) 伏笔")
                }
                .font(.caption.weight(.medium))
                .foregroundStyle(Theme.secondaryText)
                .padding(.horizontal, 10).padding(.vertical, 5)
                .background(Theme.surface, in: Capsule())
                .overlay(Capsule().stroke(Theme.border, lineWidth: 1))
            }

            Spacer()

            if let score {
                Text("QC \(score)")
                    .font(.caption.weight(.semibold).monospacedDigit())
                    .foregroundStyle(score >= QualityEngine.passThreshold ? Theme.jade : Theme.amber)
                    .padding(.horizontal, 9).padding(.vertical, 5)
                    .background(score >= QualityEngine.passThreshold ? Theme.jadeSoft : Theme.amberSoft, in: Capsule())
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(Theme.canvas)
        .overlay(alignment: .bottom) { Divider().opacity(0.6) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("agentContextStrip")
    }

    private var starterHub: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Image(systemName: "sparkles")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.accent)
                        .frame(width: 30, height: 30)
                        .background(Theme.accentSoft, in: RoundedRectangle(cornerRadius: 9))
                    Text("Novel Agent")
                        .font(.title3.weight(.bold))
                        .foregroundStyle(Theme.primaryText)
                }
                Text("先查设定集与前文，再规划、起草、质检并自动自愈。所有改动先给你对比审阅，满意再写入正文。")
                    .font(.subheadline)
                    .foregroundStyle(Theme.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.top, 8)

            LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                actionTile(
                    id: "quickContinue",
                    icon: "wand.and.stars",
                    tint: Theme.accent,
                    bg: Theme.accentSoft,
                    title: "续写并自动质检",
                    subtitle: "查设定 + 续写 + 低于82分自动自愈"
                ) {
                    workspace.sendInstruction("先查阅设定集与当前章节，保持文风克制冷峻，接着末段续写约 500 字强悬念剧情，并用 propose_chapter 提交。")
                }

                actionTile(
                    id: "quickBranches",
                    icon: "arrow.triangle.branch",
                    tint: Theme.amber,
                    bg: Theme.amberSoft,
                    title: "推演剧情分支",
                    subtitle: "生成 3 个高张力走向供拍板"
                ) {
                    workspace.sendInstruction("结合人物动机和未回收伏笔，用 propose_plot_branches 为下一段剧情推演 3 个不同走向与后果评估。")
                }

                actionTile(
                    id: "quickOutline",
                    icon: "list.bullet.rectangle",
                    tint: Theme.jade,
                    bg: Theme.jadeSoft,
                    title: "规划章纲与人物",
                    subtitle: "生成后续 3 章大纲与新角色入库"
                ) {
                    workspace.sendInstruction("基于当前故事圣经和第 1 章悬念，用 propose_codex_updates 规划第 1 到第 3 章详细章纲，并补充 1 位关键新人物。")
                }

                actionTile(
                    id: "quickOfflineTidy",
                    icon: "checkmark.shield",
                    tint: Theme.primaryText,
                    bg: Theme.surfaceMuted,
                    title: "离线质检与排版",
                    subtitle: "无需联网 · 5 维评分 + 红绿 Diff"
                ) {
                    workspace.runOfflineTidy()
                }
            }

            if !workspace.isModelReady {
                Button {
                    workspace.showModelSettings = true
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "key.fill")
                            .font(.subheadline)
                            .foregroundStyle(Theme.accent)
                            .frame(width: 34, height: 34)
                            .background(Theme.accentSoft, in: RoundedRectangle(cornerRadius: 10))
                        VStack(alignment: .leading, spacing: 2) {
                            Text("连接你的 AI 模型（BYOK / 局域网 Ollama）")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Theme.primaryText)
                            Text("Key 仅存本机 Keychain，支持 DeepSeek / Claude / OpenAI / 千问")
                                .font(.caption)
                                .foregroundStyle(Theme.secondaryText)
                        }
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Theme.secondaryText)
                    }
                    .padding(14)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
                    .overlay(RoundedRectangle(cornerRadius: 16).stroke(Theme.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("configureModelCard")
            }
        }
    }

    private func actionTile(
        id: String,
        icon: String,
        tint: Color,
        bg: Color,
        title: String,
        subtitle: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                Image(systemName: icon)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(tint)
                    .frame(width: 34, height: 34)
                    .background(bg, in: RoundedRectangle(cornerRadius: 10))
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.primaryText)
                    .lineLimit(1)
                Text(subtitle)
                    .font(.caption)
                    .foregroundStyle(Theme.secondaryText)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
            .padding(14)
            .frame(maxWidth: .infinity, minHeight: 128, alignment: .topLeading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Theme.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }

    private var composerBar: some View {
        HStack(alignment: .bottom, spacing: 10) {
            Menu {
                Button("离线质检与排版", systemImage: "checkmark.shield") { workspace.runOfflineTidy() }
                Button("推演 3 个剧情分支", systemImage: "arrow.triangle.branch") {
                    workspace.sendInstruction("结合人物与伏笔，用 propose_plot_branches 给出 3 个高张力剧情分支。")
                }
                Button("从本章提取人物和伏笔", systemImage: "person.badge.plus") {
                    workspace.sendInstruction("阅读当前章节正文，用 propose_codex_updates 提取或更新人物状态与未回收伏笔。")
                }
                if !project.messages.isEmpty {
                    Divider()
                    Button("清空对话记录", systemImage: "trash", role: .destructive) { workspace.clearChatHistory() }
                }
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.secondaryText)
                    .frame(width: 36, height: 36)
                    .background(Theme.surfaceMuted, in: Circle())
            }
            .accessibilityIdentifier("agentToolsMenu")

            TextField("给写作 Agent 下指令…", text: $input, axis: .vertical)
                .lineLimit(1...4)
                .font(.body)
                .focused($inputFocused)
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(Theme.surfaceMuted, in: RoundedRectangle(cornerRadius: 20))
                .accessibilityIdentifier("agentInput")

            if workspace.isRunningAgent {
                Button {
                    workspace.stopAgent()
                } label: {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 36, height: 36)
                        .background(Theme.coral, in: Circle())
                }
                .accessibilityIdentifier("stopAgentButton")
            } else {
                Button {
                    let cmd = input
                    input = ""
                    inputFocused = false
                    workspace.sendInstruction(cmd)
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 36, height: 36)
                        .background(input.clean.isEmpty ? Theme.secondaryText.opacity(0.35) : Theme.accent, in: Circle())
                }
                .disabled(input.clean.isEmpty)
                .accessibilityIdentifier("sendAgentButton")
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Theme.surface)
        .overlay(alignment: .top) { Divider().opacity(0.6) }
    }
}

private struct LiveTraceCard: View {
    let steps: [ToolTraceStep]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Agent 正在自主执行")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.primaryText)
            }
            ForEach(steps) { step in
                TraceStepRow(step: step)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Theme.accent.opacity(0.35), lineWidth: 1))
    }
}

private struct TraceStepRow: View {
    let step: ToolTraceStep

    private var iconName: String {
        switch step.tool {
        case "read_story_vault": return "books.vertical"
        case "read_chapter": return "doc.text.magnifyingglass"
        case "search_codex": return "magnifyingglass"
        case "run_qc": return "checkmark.shield"
        case "propose_chapter": return "square.and.pencil"
        case "propose_plot_branches": return "arrow.triangle.branch"
        case "propose_codex_updates": return "person.badge.plus"
        default: return "sparkles"
        }
    }

    var body: some View {
        HStack(alignment: .top, spacing: 9) {
            Image(systemName: step.status == .done ? "checkmark.circle.fill" : iconName)
                .font(.caption)
                .foregroundStyle(step.status == .done ? Theme.jade : Theme.accent)
                .padding(.top, 2)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(step.label)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Theme.primaryText)
                    if step.durationMs > 0 {
                        Text("\(step.durationMs)ms")
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(Theme.secondaryText)
                    }
                }
                if !step.detail.isEmpty {
                    Text(step.detail)
                        .font(.caption)
                        .foregroundStyle(Theme.secondaryText)
                }
            }
        }
    }
}

private struct MessageRow: View {
    let message: AgentMessage
    let workspace: WorkspaceState
    @State private var showTraces = true

    var body: some View {
        if message.role == .user {
            HStack {
                Spacer(minLength: 48)
                Text(message.content)
                    .font(.body)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(Theme.accent, in: RoundedRectangle(cornerRadius: 18))
            }
        } else {
            VStack(alignment: .leading, spacing: 10) {
                if !message.traces.isEmpty {
                    DisclosureGroup(isExpanded: $showTraces) {
                        VStack(alignment: .leading, spacing: 8) {
                            ForEach(message.traces) { step in
                                TraceStepRow(step: step)
                            }
                        }
                        .padding(.top, 6)
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "cpu")
                                .font(.caption)
                                .foregroundStyle(Theme.accent)
                            Text("已执行 \(message.traces.count) 步工具调用")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(Theme.secondaryText)
                        }
                    }
                    .padding(12)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.border, lineWidth: 1))
                }

                if !message.content.isEmpty {
                    Text(message.content)
                        .font(.body)
                        .foregroundStyle(Theme.primaryText)
                        .textSelection(.enabled)
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Theme.border, lineWidth: 1))
                }

                if let proposal = message.proposal {
                    ProposalCardView(proposal: proposal, workspace: workspace)
                }
            }
        }
    }
}

private struct ProposalCardView: View {
    let proposal: Proposal
    let workspace: WorkspaceState
    @State private var showFullText = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(proposal.title)
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(Theme.primaryText)
                    if !proposal.summary.isEmpty {
                        Text(proposal.summary)
                            .font(.caption)
                            .foregroundStyle(Theme.secondaryText)
                    }
                }
                Spacer()
                if let after = proposal.afterQC {
                    qcBadge(before: proposal.beforeQC, after: after)
                }
            }

            switch proposal.kind {
            case .chapterText:
                chapterDiffBody
            case .plotBranches:
                branchesBody
            case .codexUpdate, .outlinePlan:
                codexSummaryBody
            case .chapterOutline:
                Text(proposal.afterText)
                    .font(.subheadline)
                    .foregroundStyle(Theme.primaryText)
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 10))
            }

            if proposal.kind != .plotBranches {
                HStack(spacing: 10) {
                    if proposal.applied {
                        Label("已采纳写入", systemImage: "checkmark.circle.fill")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.jade)
                        Spacer()
                        Button("去写作页查看") { workspace.activeTab = .writer }
                            .font(.subheadline.weight(.medium))
                    } else {
                        Button {
                            workspace.applyProposal(proposal)
                        } label: {
                            Label(applyButtonTitle, systemImage: "checkmark")
                                .font(.subheadline.weight(.semibold))
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.regular)
                        .accessibilityIdentifier("applyProposalButton")
                    }
                }
            }
        }
        .padding(14)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Theme.accent.opacity(0.35), lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("proposalCard")
    }

    private var applyButtonTitle: String {
        switch proposal.kind {
        case .chapterText: return "采纳并写入章节"
        case .codexUpdate: return "一键写入设定集"
        case .outlinePlan: return "应用为章节目录"
        case .chapterOutline: return "更新本章章纲"
        case .plotBranches: return "采纳"
        }
    }

    private func qcBadge(before: Int?, after: Int) -> some View {
        let label = before.map { "\($0) → \(after)" } ?? "QC \(after)"
        let pass = after >= QualityEngine.passThreshold
        return Text(label)
            .font(.caption.weight(.bold).monospacedDigit())
            .foregroundStyle(pass ? Theme.jade : Theme.amber)
            .padding(.horizontal, 9)
            .padding(.vertical, 4)
            .background(pass ? Theme.jadeSoft : Theme.amberSoft, in: Capsule())
    }

    private var chapterDiffBody: some View {
        VStack(alignment: .leading, spacing: 8) {
            Picker("预览模式", selection: $showFullText) {
                Text("逐段对比").tag(false)
                Text("完整成稿").tag(true)
            }
            .pickerStyle(.segmented)

            if showFullText {
                Text(proposal.afterText)
                    .font(.subheadline)
                    .lineSpacing(5)
                    .foregroundStyle(Theme.primaryText)
                    .textSelection(.enabled)
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 10))
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(proposal.diff) { row in
                        diffRow(row)
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("proposalDiffList")
            }
        }
    }

    @ViewBuilder
    private func diffRow(_ row: DiffParagraph) -> some View {
        switch row.kind {
        case .same:
            Text(row.text)
                .font(.subheadline)
                .foregroundStyle(Theme.secondaryText)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 10))
        case .removed:
            HStack(alignment: .top, spacing: 8) {
                Text("−").font(.subheadline.weight(.bold).monospaced()).foregroundStyle(Theme.coral)
                Text(row.text)
                    .font(.subheadline)
                    .strikethrough(true, color: Theme.coral)
                    .foregroundStyle(Theme.coral)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(10)
            .background(Theme.coralSoft, in: RoundedRectangle(cornerRadius: 10))
        case .added:
            HStack(alignment: .top, spacing: 8) {
                Text("+").font(.subheadline.weight(.bold).monospaced()).foregroundStyle(Theme.jade)
                Text(row.text)
                    .font(.subheadline)
                    .foregroundStyle(Theme.primaryText)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(10)
            .background(Theme.jadeSoft, in: RoundedRectangle(cornerRadius: 10))
        }
    }

    private var branchesBody: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(proposal.branches) { option in
                Button {
                    workspace.chooseBranch(option)
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(option.title)
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Theme.primaryText)
                            Spacer()
                            Text(option.tension)
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(Theme.accent)
                                .padding(.horizontal, 8).padding(.vertical, 3)
                                .background(Theme.accentSoft, in: Capsule())
                        }
                        if !option.consequence.isEmpty {
                            Text(option.consequence)
                                .font(.caption)
                                .foregroundStyle(Theme.secondaryText)
                                .multilineTextAlignment(.leading)
                        }
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
            }
        }
    }

    private var codexSummaryBody: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(proposal.characters) { c in
                Label("人物：\(c.name)（\(c.role)）", systemImage: "person.fill")
                    .font(.caption).foregroundStyle(Theme.primaryText)
            }
            ForEach(proposal.threads) { t in
                Label("伏笔：\(t.title)", systemImage: "bookmark.fill")
                    .font(.caption).foregroundStyle(Theme.primaryText)
            }
            ForEach(proposal.chapters) { ch in
                VStack(alignment: .leading, spacing: 2) {
                    Text(ch.title).font(.caption.weight(.semibold)).foregroundStyle(Theme.primaryText)
                    Text(ch.outline).font(.caption).foregroundStyle(Theme.secondaryText)
                }
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 8))
            }
        }
    }
}
