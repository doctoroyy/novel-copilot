import SwiftUI

struct WriterView: View {
    @Bindable var workspace: WorkspaceState
    @State private var showChapters = false
    @State private var showQC = false
    @State private var exporting = false
    @FocusState private var focused: Bool

    private var chapterBinding: Binding<Chapter> {
        Binding(
            get: { workspace.currentProject.currentChapter },
            set: {
                var project = workspace.currentProject
                project.currentChapter = $0
                workspace.currentProject = project
            }
        )
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                chapterHeader
                Divider().opacity(0.6)
                TextEditor(text: chapterBinding.text)
                    .id(workspace.currentProject.currentChapter.id)
                    .font(.system(size: 18))
                    .lineSpacing(8)
                    .foregroundStyle(Theme.primaryText)
                    .scrollContentBackground(.hidden)
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                    .focused($focused)
                    .scrollDismissesKeyboard(.interactively)
                    .overlay(alignment: .topLeading) {
                        if workspace.currentProject.currentChapter.text.isEmpty {
                            Text("在这里写正文，或者切到 Agent 让副驾驶先起草…")
                                .font(.system(size: 18))
                                .foregroundStyle(Theme.secondaryText.opacity(0.7))
                                .padding(.horizontal, 21)
                                .padding(.top, 18)
                                .allowsHitTesting(false)
                        }
                    }
                    .accessibilityIdentifier("manuscriptEditor")
                bottomBar
            }
            .background(Theme.surface.ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                TopWorkspaceToolbar(workspace: workspace)
            }
            .sheet(isPresented: $showChapters) {
                ChapterDrawerSheet(workspace: workspace)
            }
            .sheet(isPresented: $showQC) {
                QCSheet(workspace: workspace)
            }
            .fileExporter(
                isPresented: $exporting,
                document: TextFile(workspace.currentProject.exportedManuscript),
                contentType: .plainText,
                defaultFilename: workspace.currentProject.title
            ) { result in
                if case .failure(let error) = result {
                    workspace.bannerError = error.localizedDescription
                }
            }
        }
    }

    private var chapterHeader: some View {
        let ch = workspace.currentProject.currentChapter
        let score = ch.qcReport?.totalScore ?? QualityEngine.evaluate(
            text: ch.text, project: workspace.currentProject, chapterIndex: workspace.currentProject.currentIndex
        ).totalScore

        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text("\(ch.text.count) 字")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(Theme.secondaryText)
                Text("·").foregroundStyle(Theme.secondaryText)
                Text(ch.status.rawValue)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(ch.status == .approved ? Theme.jade : Theme.secondaryText)
                Spacer()
                Button {
                    showQC = true
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "checkmark.shield.fill").font(.caption2)
                        Text("QC \(score)").font(.caption.weight(.semibold).monospacedDigit())
                    }
                    .foregroundStyle(score >= QualityEngine.passThreshold ? Theme.jade : Theme.amber)
                    .padding(.horizontal, 9).padding(.vertical, 4)
                    .background(score >= QualityEngine.passThreshold ? Theme.jadeSoft : Theme.amberSoft, in: Capsule())
                }
                .accessibilityIdentifier("qcBadgeButton")

                Button { exporting = true } label: {
                    Image(systemName: "square.and.arrow.up")
                        .font(.subheadline)
                        .foregroundStyle(Theme.secondaryText)
                }
                .accessibilityIdentifier("exportButton")
            }

            TextField("章节标题", text: chapterBinding.title)
                .font(.title3.weight(.bold))
                .foregroundStyle(Theme.primaryText)
                .focused($focused)
                .accessibilityIdentifier("chapterTitleField")
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
        .background(Theme.canvas.opacity(0.65))
    }

    private var bottomBar: some View {
        let ch = workspace.currentProject.currentChapter
        return HStack(spacing: 10) {
            Button {
                showChapters = true
            } label: {
                Label("目录 (\(workspace.currentProject.chapters.count))", systemImage: "list.bullet")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Theme.primaryText)
            }
            .accessibilityIdentifier("chaptersDrawerButton")

            Spacer()

            if ch.canUndo {
                Button {
                    workspace.undoCurrentChapter()
                } label: {
                    Label("撤销采纳", systemImage: "arrow.uturn.backward")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Theme.coral)
                }
                .accessibilityIdentifier("undoApplyButton")
            }

            if focused {
                Button {
                    focused = false
                } label: {
                    Image(systemName: "keyboard.chevron.compact.down")
                        .foregroundStyle(Theme.secondaryText)
                }
            }

            Button {
                focused = false
                workspace.activeTab = .agent
            } label: {
                Label("问 Agent", systemImage: "sparkles")
                    .font(.subheadline.weight(.semibold))
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.small)
            .accessibilityIdentifier("askAgentFromWriterButton")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(Theme.canvas)
        .overlay(alignment: .top) { Divider().opacity(0.6) }
    }
}

private struct ChapterDrawerSheet: View {
    @Bindable var workspace: WorkspaceState
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Button {
                        var project = workspace.currentProject
                        project.addChapter()
                        workspace.currentProject = project
                        workspace.flushSave()
                        dismiss()
                    } label: {
                        Label("新建章节", systemImage: "plus.circle.fill")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(Theme.accent)
                    }
                    .accessibilityIdentifier("addChapterButton")
                }

                Section("章节目录（\(workspace.currentProject.chapters.count) 章）") {
                    ForEach(workspace.currentProject.chapters) { chapter in
                        let isCurrent = chapter.id == workspace.currentProject.currentChapter.id
                        Button {
                            var project = workspace.currentProject
                            project.selectChapter(chapter.id)
                            workspace.currentProject = project
                            dismiss()
                        } label: {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(chapter.title)
                                        .font(.body.weight(isCurrent ? .semibold : .regular))
                                        .foregroundStyle(Theme.primaryText)
                                    HStack(spacing: 8) {
                                        Text("\(chapter.text.count) 字").monospacedDigit()
                                        Text("·")
                                        Text(chapter.status.rawValue)
                                        if let score = chapter.qcReport?.totalScore {
                                            Text("· QC \(score)").monospacedDigit()
                                        }
                                    }
                                    .font(.caption)
                                    .foregroundStyle(Theme.secondaryText)
                                }
                                Spacer()
                                if isCurrent {
                                    Image(systemName: "checkmark")
                                        .font(.subheadline.weight(.bold))
                                        .foregroundStyle(Theme.accent)
                                }
                            }
                        }
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                            if workspace.currentProject.chapters.count > 1 {
                                Button("删除", role: .destructive) {
                                    var project = workspace.currentProject
                                    project.removeChapter(chapter.id)
                                    workspace.currentProject = project
                                    workspace.flushSave()
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("章节目录")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") { dismiss() }
                }
            }
        }
    }
}

private struct QCSheet: View {
    @Bindable var workspace: WorkspaceState
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let report = QualityEngine.evaluate(
            text: workspace.currentProject.currentChapter.text,
            project: workspace.currentProject,
            chapterIndex: workspace.currentProject.currentIndex
        )
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    HStack {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("本章 5 维质量诊断")
                                .font(.headline)
                                .foregroundStyle(Theme.primaryText)
                            Text(report.totalScore >= QualityEngine.passThreshold ? "达到定稿标准" : "低于 82 分，建议交给 Agent 自愈修补")
                                .font(.caption)
                                .foregroundStyle(Theme.secondaryText)
                        }
                        Spacer()
                        Text("\(report.totalScore)")
                            .font(.system(size: 36, weight: .bold, design: .rounded).monospacedDigit())
                            .foregroundStyle(report.totalScore >= QualityEngine.passThreshold ? Theme.jade : Theme.amber)
                    }
                    .padding(16)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))

                    VStack(spacing: 12) {
                        ForEach(report.dimensions) { dim in
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text(dim.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.primaryText)
                                    Spacer()
                                    Text("\(dim.score)/100")
                                        .font(.caption.weight(.bold).monospacedDigit())
                                        .foregroundStyle(dim.score >= 85 ? Theme.jade : Theme.amber)
                                }
                                ProgressView(value: Double(dim.score), total: 100)
                                    .tint(dim.score >= 85 ? Theme.jade : Theme.amber)
                                Text(dim.note).font(.caption).foregroundStyle(Theme.secondaryText)
                            }
                            .padding(14)
                            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
                        }
                    }

                    HStack(spacing: 12) {
                        Button {
                            workspace.approveCurrentChapter()
                            dismiss()
                        } label: {
                            Label("批准定稿", systemImage: "checkmark.seal.fill")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)

                        Button {
                            dismiss()
                            workspace.activeTab = .agent
                            let tips = report.suggestions.joined(separator: "；")
                            workspace.sendInstruction("请根据质检问题（\(tips.isEmpty ? "强化冲突与钩子" : tips)）精修当前章节并用 propose_chapter 提交。")
                        } label: {
                            Label("让 Agent 修补", systemImage: "sparkles")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                    }
                }
                .padding(16)
            }
            .background(Theme.canvas.ignoresSafeArea())
            .navigationTitle("质量诊断")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("关闭") { dismiss() }
                }
            }
        }
    }
}
