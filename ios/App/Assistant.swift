import SwiftUI

struct Assistant: View {
    @Binding var book: Book
    @State private var goal = ""
    @State private var message = ""
    @State private var progress = ""
    @State private var reviewMode = ReviewMode.diff
    @State private var job: Task<Void, Never>?
    @Environment(\.dismiss) private var dismiss

    private enum ReviewMode: String, CaseIterable {
        case diff = "逐段对比"
        case full = "完整成稿"
    }

    private static let quickGoals = [
        "推进悬念，留下下一章钩子",
        "放慢节奏，补足人物神态与对话",
        "收紧段落，删去冗余说明"
    ]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if let change = book.chapter.pending { review(change) }
                    else if job != nil { working }
                    else { tasks }
                    if !message.isEmpty { Text(message).foregroundStyle(Color.seal) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(22)
            }
            .background(Color.paper)
            .navigationTitle(book.chapter.pending == nil ? "写作助手" : "审阅修改")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("关闭") { dismiss() } }
            .onDisappear { job?.cancel() }
        }
    }

    private var working: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 12) {
                ProgressView()
                Text(progress.isEmpty ? "正在阅读书稿与设定…" : progress)
                    .font(.headline).foregroundStyle(Color.ink)
            }
            Text("修改会先以提案形式呈现，由你审阅后再写入正文。")
                .font(.footnote).foregroundStyle(.secondary)
            Button("停止任务", role: .cancel) { job?.cancel() }
                .buttonStyle(.bordered)
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.sheet, in: RoundedRectangle(cornerRadius: 14))
    }

    private var contextBar: some View {
        let hasPrevious = book.chapters.prefix(book.index).last.map { !$0.text.clean.isEmpty } ?? false
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("已读取本地上下文", systemImage: "doc.text.magnifyingglass")
                    .font(.subheadline.bold()).foregroundStyle(Color.ink)
                Spacer()
                Text("\(book.chapter.text.count) 字").font(.caption).foregroundStyle(.secondary).monospacedDigit()
            }
            HStack(spacing: 8) {
                contextTag("人物设定", active: !book.notes.clean.isEmpty)
                contextTag("前章衔接", active: hasPrevious)
                contextTag("本章章纲", active: !book.chapter.outline.clean.isEmpty)
            }
        }
        .padding(14)
        .background(Color.sheet, in: RoundedRectangle(cornerRadius: 14))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("contextBar")
    }

    private func contextTag(_ title: String, active: Bool) -> some View {
        Label(title, systemImage: active ? "checkmark.circle.fill" : "circle.dashed")
            .font(.caption)
            .foregroundStyle(active ? Color.addedInk : .secondary)
            .padding(.horizontal, 9).padding(.vertical, 5)
            .background(active ? Color.addedBg : Color.paper, in: Capsule())
    }

    private var tasks: some View {
        VStack(alignment: .leading, spacing: 18) {
            contextBar
            Text("离线审校与整理").font(.song(23).bold()).foregroundStyle(Color.ink)
            Text(diagnosis).font(.subheadline).foregroundStyle(.secondary)
            HStack {
                task(.tidy, "text.alignleft")
                task(.extract, "list.number")
            }
            Divider()
            Text("端侧创作").font(.song(23).bold()).foregroundStyle(Color.ink)
            if let reason = DeviceWriter.limitation {
                VStack(alignment: .leading, spacing: 6) {
                    Label(reason, systemImage: "info.circle").font(.callout).foregroundStyle(Color.ink)
                    Text("离线审校、排版整理、章纲提取、章节管理与纯文本导入导出均可在断网环境正常使用。")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.sheet, in: RoundedRectangle(cornerRadius: 12))
            } else { generation }
        }
    }

    private var diagnosis: String {
        if book.chapter.text.clean.isEmpty { return "写下正文后，可在这里检查重复段落、书名号和中文双引号。" }
        let issues = Agent.audit(book.chapter.text)
        return issues.isEmpty ? "未发现相邻重复段落或引号、书名号配对问题。" : issues.joined(separator: "，")
    }

    private func task(_ action: Action, _ icon: String) -> some View {
        Button { start(action) } label: {
            Label(action.rawValue, systemImage: icon)
                .frame(maxWidth: .infinity, minHeight: 36)
        }.buttonStyle(.bordered).tint(.ink)
    }

    private var generation: some View {
        VStack(alignment: .leading, spacing: 12) {
            TextField("例如，让她发现寄信人就在船上…", text: $goal, axis: .vertical)
                .lineLimit(3...6).padding().background(Color.sheet, in: RoundedRectangle(cornerRadius: 12))
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Self.quickGoals, id: \.self) { preset in
                        Button(preset) { goal = preset }
                            .font(.caption)
                            .buttonStyle(.bordered)
                            .tint(.ink)
                    }
                }
            }
            Text("先梳理人物设定、前章结尾与本章章纲拟定计划，再起草并自动复查一次。润色仅修改最后 500 字。")
                .font(.footnote).foregroundStyle(.secondary)
            HStack { task(.plan, "map"); task(.rewrite, "pencil.line") }
            task(.extend, "sparkles")
        }
    }

    private func start(_ action: Action) {
        message = ""
        let snapshot = book
        job = Task {
            defer { job = nil }
            do {
                let change = try await Agent.run(action, book: snapshot, goal: goal, writer: DeviceWriter()) { step in
                    await MainActor.run { progress = step }
                }
                try Task.checkCancellation()
                if change.before == change.after { message = "已检查，无需改动。"; return }
                reviewMode = .diff
                book.chapter.pending = change
            } catch is CancellationError { message = "任务已停止，原稿未改动。" }
            catch { message = error.localizedDescription }
        }
    }

    private func review(_ change: Proposal) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(change.target == .text ? "正文修改稿" : "章纲修改稿").font(.song(23).bold()).foregroundStyle(Color.ink)
            if !change.steps.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(change.steps.enumerated()), id: \.offset) { _, step in
                        Label(step, systemImage: "checkmark.seal").font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.sheet, in: RoundedRectangle(cornerRadius: 12))
            }
            HStack {
                Button("放弃修改", role: .destructive) { book.chapter.pending = nil; message = "" }
                    .accessibilityIdentifier("discardProposal")
                Spacer()
                Button("采纳修改") {
                    do { try book.chapter.accept(); dismiss() }
                    catch { message = error.localizedDescription }
                }.buttonStyle(.borderedProminent).accessibilityIdentifier("acceptProposal")
            }
            Picker("查看方式", selection: $reviewMode) {
                ForEach(ReviewMode.allCases, id: \.self) { mode in
                    Text(mode.rawValue).tag(mode)
                }
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("reviewMode")

            if reviewMode == .diff {
                diffList(change.changes)
            } else {
                DisclosureGroup("查看原稿") { manuscript(change.before) }
                manuscript(change.after)
            }
        }
    }

    private func diffList(_ changes: [Proposal.Change]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(changes.enumerated()), id: \.offset) { _, item in
                diffRow(item)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("proposalDiff")
    }

    @ViewBuilder
    private func diffRow(_ item: Proposal.Change) -> some View {
        switch item {
        case .same(let line):
            Text(line)
                .font(.song(17)).lineSpacing(6).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(Color.sheet, in: RoundedRectangle(cornerRadius: 10))
        case .removed(let line):
            HStack(alignment: .top, spacing: 10) {
                Text("−").font(.headline.monospaced()).foregroundStyle(Color.removedInk)
                Text(line)
                    .font(.song(17)).lineSpacing(6)
                    .strikethrough(true, color: Color.removedInk)
                    .foregroundStyle(Color.removedInk)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(12)
            .background(Color.removedBg, in: RoundedRectangle(cornerRadius: 10))
        case .added(let line):
            HStack(alignment: .top, spacing: 10) {
                Text("+").font(.headline.monospaced()).foregroundStyle(Color.addedInk)
                Text(line)
                    .font(.song(17)).lineSpacing(6)
                    .foregroundStyle(Color.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(12)
            .background(Color.addedBg, in: RoundedRectangle(cornerRadius: 10))
        }
    }

    private func manuscript(_ value: String) -> some View {
        Text(value).font(.song(18)).lineSpacing(7).textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading).padding()
            .background(Color.sheet, in: RoundedRectangle(cornerRadius: 12))
    }
}
