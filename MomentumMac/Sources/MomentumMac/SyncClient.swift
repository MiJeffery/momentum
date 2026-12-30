import Foundation

struct AuthUser: Codable, Sendable {
    let id: String
    let email: String
}

struct AuthResponse: Codable, Sendable {
    let token: String
    let user: AuthUser
}

struct SyncRequestBody: Codable, Sendable {
    let lastSyncedAt: Int64
    let changes: [MomentumItem]
}

struct SyncResponseBody: Codable, Sendable {
    let serverTime: Int64
    let items: [MomentumItem]
}

struct APIErrorResponse: Codable, Sendable {
    let error: String
}

enum SyncError: LocalizedError {
    case invalidURL
    case serverError(String)
    case unauthorized

    var errorDescription: String? {
        switch self {
        case .invalidURL: return "Worker 地址格式不正确"
        case .serverError(let msg): return msg
        case .unauthorized: return "登录已过期，请重新登录"
        }
    }
}

final class SyncClient: Sendable {
    private let session: URLSession

    init(configuration: URLSessionConfiguration = .default) {
        configuration.timeoutIntervalForRequest = 15
        self.session = URLSession(configuration: configuration)
    }

    private func buildURL(base: String, path: String) throws -> URL {
        let trimmed = base.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !trimmed.isEmpty, let url = URL(string: trimmed + path) else {
            throw SyncError.invalidURL
        }
        return url
    }

    func register(serverURL: String, email: String, password: String) async throws -> AuthResponse {
        try await authRequest(serverURL: serverURL, path: "/api/auth/register", email: email, password: password)
    }

    func login(serverURL: String, email: String, password: String) async throws -> AuthResponse {
        try await authRequest(serverURL: serverURL, path: "/api/auth/login", email: email, password: password)
    }

    private func authRequest(serverURL: String, path: String, email: String, password: String) async throws -> AuthResponse {
        let url = try buildURL(base: serverURL, path: path)
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONEncoder().encode(["email": email, "password": password])

        let (data, response) = try await session.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 500
        if status >= 400 {
            let apiErr = try? JSONDecoder().decode(APIErrorResponse.self, from: data)
            throw SyncError.serverError(apiErr?.error ?? "请求失败 (\(status))")
        }
        return try JSONDecoder().decode(AuthResponse.self, from: data)
    }

    func sync(serverURL: String, token: String, lastSyncedAt: Int64, changes: [MomentumItem]) async throws -> SyncResponseBody {
        let url = try buildURL(base: serverURL, path: "/api/sync")
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.httpBody = try JSONEncoder().encode(SyncRequestBody(lastSyncedAt: lastSyncedAt, changes: changes))

        let (data, response) = try await session.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 500
        if status == 401 {
            throw SyncError.unauthorized
        }
        guard (200..<300).contains(status) else {
            let apiErr = try? JSONDecoder().decode(APIErrorResponse.self, from: data)
            throw SyncError.serverError(apiErr?.error ?? "同步失败 (\(status))")
        }
        return try JSONDecoder().decode(SyncResponseBody.self, from: data)
    }
}
