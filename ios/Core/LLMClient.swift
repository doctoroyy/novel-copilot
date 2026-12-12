import Foundation

struct ToolSpec: Sendable, Equatable {
    let name: String
    let description: String
    let parametersJSON: String
}

struct ToolCall: Sendable, Equatable, Codable {
    let id: String
    let name: String
    let argumentsJSON: String
}

struct LLMMessage: Sendable, Equatable {
    enum Role: String, Sendable { case system, user, assistant, tool }
    let role: Role
    let content: String
    let toolCalls: [ToolCall]
    let toolCallId: String?
    let toolName: String?

    init(role: Role, content: String, toolCalls: [ToolCall] = [], toolCallId: String? = nil, toolName: String? = nil) {
        self.role = role
        self.content = content
        self.toolCalls = toolCalls
        self.toolCallId = toolCallId
        self.toolName = toolName
    }
}

struct ModelResponse: Sendable, Equatable {
    let text: String
    let toolCalls: [ToolCall]
}

protocol ChatModel: Sendable {
    func complete(messages: [LLMMessage], tools: [ToolSpec]) async throws -> ModelResponse
}

protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, Int)
}

enum JSONRequestHelper {
    static func post(urlString: String, headers: [String: String], payload: [String: Any]) throws -> URLRequest {
        guard let url = URL(string: urlString) else { throw StudioError("模型接口地址无效：\(urlString)") }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 120
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        for (k, v) in headers where !v.clean.isEmpty {
            req.setValue(v, forHTTPHeaderField: k)
        }
        req.httpBody = try JSONSerialization.data(withJSONObject: payload)
        return req
    }

    static func execute(_ request: URLRequest, via transport: HTTPTransport) async throws -> Data {
        let (data, status) = try await transport.send(request)
        guard (200..<300).contains(status) else {
            throw StudioError(extractError(data: data, status: status))
        }
        return data
    }

    static func normalizedBase(_ base: String) -> String {
        base.clean.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }

    static func parseSchema(_ json: String) -> Any {
        (try? JSONSerialization.jsonObject(with: Data(json.utf8))) ?? [:]
    }

    static func extractError(data: Data, status: Int) -> String {
        if let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let err = root["error"] as? [String: Any],
           let msg = err["message"] as? String, !msg.clean.isEmpty {
            return "模型接口报错（HTTP \(status)）：\(msg.clean)"
        }
        let snippet = String(decoding: data.prefix(160), as: UTF8.self).clean
        return snippet.isEmpty ? "模型请求失败（HTTP \(status)）。" : "模型请求失败（HTTP \(status)）：\(snippet)"
    }
}

struct OpenAICompatibleClient: ChatModel {
    let baseURL: String
    let apiKey: String
    let model: String
    let transport: HTTPTransport

    func complete(messages: [LLMMessage], tools: [ToolSpec]) async throws -> ModelResponse {
        var payload: [String: Any] = [
            "model": model.clean,
            "messages": messages.map(Self.encodeMessage),
            "temperature": 0.7
        ]
        if !tools.isEmpty {
            payload["tools"] = tools.map {
                ["type": "function", "function": ["name": $0.name, "description": $0.description, "parameters": JSONRequestHelper.parseSchema($0.parametersJSON)]] as [String: Any]
            }
            payload["tool_choice"] = "auto"
        }
        let headers = apiKey.clean.isEmpty ? [:] : ["Authorization": "Bearer \(apiKey.clean)"]
        let req = try JSONRequestHelper.post(urlString: Self.endpointURL(base: baseURL), headers: headers, payload: payload)
        return try Self.parseResponse(await JSONRequestHelper.execute(req, via: transport))
    }

    static func endpointURL(base: String) -> String {
        let trimmed = JSONRequestHelper.normalizedBase(base)
        return trimmed.hasSuffix("/chat/completions") ? trimmed : trimmed + "/chat/completions"
    }

    static func parseResponse(_ data: Data) throws -> ModelResponse {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let choices = root["choices"] as? [[String: Any]],
              let message = choices.first?["message"] as? [String: Any] else {
            throw StudioError("模型返回格式无法解析。")
        }
        let text = (message["content"] as? String ?? "").clean
        let rawCalls = message["tool_calls"] as? [[String: Any]] ?? []
        return ModelResponse(text: text, toolCalls: rawCalls.compactMap(decodeToolCall))
    }

    private static func decodeToolCall(_ item: [String: Any]) -> ToolCall? {
        guard let fn = item["function"] as? [String: Any],
              let name = fn["name"] as? String else { return nil }
        return ToolCall(id: item["id"] as? String ?? UUID().uuidString, name: name, argumentsJSON: fn["arguments"] as? String ?? "{}")
    }

    private static func encodeMessage(_ msg: LLMMessage) -> [String: Any] {
        var obj: [String: Any] = ["role": msg.role.rawValue, "content": msg.content]
        if let id = msg.toolCallId { obj["tool_call_id"] = id }
        if !msg.toolCalls.isEmpty {
            obj["tool_calls"] = msg.toolCalls.map {
                ["id": $0.id, "type": "function", "function": ["name": $0.name, "arguments": $0.argumentsJSON]] as [String: Any]
            }
        }
        return obj
    }
}

struct AnthropicClient: ChatModel {
    let baseURL: String
    let apiKey: String
    let model: String
    let transport: HTTPTransport

    func complete(messages: [LLMMessage], tools: [ToolSpec]) async throws -> ModelResponse {
        let systemText = messages.filter { $0.role == .system }.map(\.content).joined(separator: "\n\n")
        var payload: [String: Any] = [
            "model": model.clean,
            "max_tokens": 4096,
            "messages": messages.filter { $0.role != .system }.map(Self.encodeMessage)
        ]
        if !systemText.isEmpty { payload["system"] = systemText }
        if !tools.isEmpty {
            payload["tools"] = tools.map {
                ["name": $0.name, "description": $0.description, "input_schema": JSONRequestHelper.parseSchema($0.parametersJSON)] as [String: Any]
            }
        }
        let headers = ["x-api-key": apiKey.clean, "anthropic-version": "2023-06-01"]
        let req = try JSONRequestHelper.post(urlString: Self.endpointURL(base: baseURL), headers: headers, payload: payload)
        return try Self.parseResponse(await JSONRequestHelper.execute(req, via: transport))
    }

    static func endpointURL(base: String) -> String {
        let trimmed = JSONRequestHelper.normalizedBase(base)
        if trimmed.hasSuffix("/v1/messages") { return trimmed }
        return trimmed.hasSuffix("/v1") ? trimmed + "/messages" : trimmed + "/v1/messages"
    }

    static func parseResponse(_ data: Data) throws -> ModelResponse {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let blocks = root["content"] as? [[String: Any]] else {
            throw StudioError("Anthropic 返回格式无法解析。")
        }
        let texts = blocks.compactMap { $0["type"] as? String == "text" ? $0["text"] as? String : nil }
        let calls = blocks.compactMap(decodeAnthropicTool)
        return ModelResponse(text: texts.joined(separator: "\n").clean, toolCalls: calls)
    }

    private static func decodeAnthropicTool(_ block: [String: Any]) -> ToolCall? {
        guard block["type"] as? String == "tool_use", let name = block["name"] as? String else { return nil }
        let raw = (try? JSONSerialization.data(withJSONObject: block["input"] ?? [:])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        return ToolCall(id: block["id"] as? String ?? UUID().uuidString, name: name, argumentsJSON: raw)
    }

    private static func encodeMessage(_ msg: LLMMessage) -> [String: Any] {
        if msg.role == .tool {
            return ["role": "user", "content": [["type": "tool_result", "tool_use_id": msg.toolCallId ?? "", "content": msg.content]]]
        }
        if msg.role == .assistant, !msg.toolCalls.isEmpty {
            var blocks = [[String: Any]]()
            if !msg.content.isEmpty { blocks.append(["type": "text", "text": msg.content]) }
            blocks.append(contentsOf: msg.toolCalls.map {
                ["type": "tool_use", "id": $0.id, "name": $0.name, "input": JSONRequestHelper.parseSchema($0.argumentsJSON)] as [String: Any]
            })
            return ["role": "assistant", "content": blocks]
        }
        return ["role": msg.role.rawValue, "content": msg.content]
    }
}
