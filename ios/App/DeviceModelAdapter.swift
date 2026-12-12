import Foundation
import FoundationModels

struct DeviceModelAdapter: ChatModel {
    static var limitation: String? {
        guard #available(iOS 26, *) else { return "Apple 端侧模型需要 iOS 26 或更新版本。" }
        switch SystemLanguageModel.default.availability {
        case .available:
            return SystemLanguageModel.default.supportsLocale(Locale(identifier: "zh-Hans"))
                ? nil : "系统端侧模型暂不支持中文。"
        case .unavailable(.appleIntelligenceNotEnabled):
            return "设备尚未开启 Apple 智能。"
        case .unavailable(.modelNotReady):
            return "Apple 端侧模型正在下载准备中。"
        default:
            return "当前设备或地区暂不支持 Apple 智能，建议使用 DeepSeek / Claude / OpenAI 或局域网 Ollama。"
        }
    }

    func complete(messages: [LLMMessage], tools: [ToolSpec]) async throws -> ModelResponse {
        guard #available(iOS 26, *), Self.limitation == nil else {
            throw StudioError(Self.limitation ?? "端侧模型不可用。")
        }
        let system = messages.filter { $0.role == .system }.map(\.content).joined(separator: "\n")
        let prompt = messages.filter { $0.role != .system }.map { "\($0.role.rawValue): \($0.content)" }.joined(separator: "\n\n")
        let session = LanguageModelSession(model: SystemLanguageModel.default, instructions: system)
        do {
            let reply = try await session.respond(to: prompt, options: .init(maximumResponseTokens: 1200)).content
            return ModelResponse(text: reply.clean, toolCalls: [])
        } catch {
            throw StudioError("Apple 端侧模型未能完成生成，请尝试切换自定义 API 模型。")
        }
    }
}
