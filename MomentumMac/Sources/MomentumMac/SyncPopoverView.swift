import AppKit
import SwiftUI

struct SyncPopoverView: View {
    @Bindable var store: AppStore

    @State private var serverInput: String = ""
    @State private var emailInput: String = ""
    @State private var passwordInput: String = ""
    @State private var showEmailForm: Bool = false
    @State private var isRegisterMode: Bool = false
    @State private var isSubmitting: Bool = false
    @State private var errorMessage: String = ""
    @State private var copiedToken: Bool = false

    private var l10n: L10n { store.l10n }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(l10n.accountAndSync)
                    .font(.system(size: 14, weight: .semibold))
                Spacer()
                HStack(spacing: 5) {
                    Circle()
                        .fill(statusColor)
                        .frame(width: 7, height: 7)
                    Text(statusShortText)
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                }
            }

            if store.isSignedIn {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 10) {
                        ZStack {
                            Circle()
                                .fill(Color.accentColor.opacity(0.16))
                                .frame(width: 34, height: 34)
                            Text(String(store.accountDisplayLabel.prefix(1)).uppercased())
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(Color.accentColor)
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(store.accountDisplayLabel)
                                .font(.system(size: 13.5, weight: .semibold))
                            if !store.accountEmail.isEmpty {
                                Text(store.accountEmail)
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(.secondary)
                            }
                        }
                        Spacer()
                    }

                    Divider()

                    VStack(alignment: .leading, spacing: 5) {
                        LabeledContent(l10n.cloudAddressLabel, value: store.serverURL)
                            .lineLimit(1)
                            .truncationMode(.middle)
                        LabeledContent(l10n.autoSyncLabel, value: l10n.autoSyncValue)
                        if let t = store.lastSyncTime {
                            LabeledContent(l10n.lastSyncedLabel, value: formatTime(t))
                        }
                    }
                    .font(.system(size: 11.5))
                    .foregroundStyle(.secondary)
                }

                if case .error(let msg) = store.syncState {
                    Text(msg)
                        .font(.system(size: 11.5))
                        .foregroundStyle(.red)
                }

                HStack(spacing: 8) {
                    Button(l10n.syncNow) {
                        Task { await store.syncNow() }
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)

                    Button(copiedToken ? l10n.tokenCopied : l10n.copyToken) {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(store.authToken, forType: .string)
                        copiedToken = true
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                            copiedToken = false
                        }
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)

                    Spacer()

                    Button(l10n.signOut, role: .destructive) {
                        store.logout()
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                }
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    Button {
                        store.openGitHubLogin(server: serverInput.isEmpty ? AppStore.defaultServerURL : serverInput)
                    } label: {
                        HStack(spacing: 8) {
                            Spacer()
                            Image(systemName: "person.badge.key.fill")
                                .font(.system(size: 13))
                            Text(l10n.signInWithGitHub)
                                .font(.system(size: 13, weight: .medium))
                            Spacer()
                        }
                        .padding(.vertical, 6)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)

                    HStack(spacing: 6) {
                        Text(l10n.serverLabel)
                            .font(.system(size: 11.5))
                            .foregroundStyle(.secondary)
                        TextField("https://momentum.loomaic.tech", text: $serverInput)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 11.5))
                    }

                    DisclosureGroup(isExpanded: $showEmailForm) {
                        VStack(spacing: 8) {
                            Picker("", selection: $isRegisterMode) {
                                Text(l10n.signIn).tag(false)
                                Text(l10n.register).tag(true)
                            }
                            .pickerStyle(.segmented)
                            .labelsHidden()
                            .padding(.top, 6)

                            TextField(l10n.emailPlaceholder, text: $emailInput)
                                .textFieldStyle(.roundedBorder)
                            SecureField(l10n.passwordPlaceholder, text: $passwordInput)
                                .textFieldStyle(.roundedBorder)

                            if !errorMessage.isEmpty {
                                Text(errorMessage)
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(.red)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }

                            Button {
                                submitEmailAuth()
                            } label: {
                                HStack {
                                    Spacer()
                                    if isSubmitting {
                                        ProgressView().controlSize(.small)
                                    } else {
                                        Text(isRegisterMode ? l10n.registerAndSync : l10n.loginAndSync)
                                    }
                                    Spacer()
                                }
                            }
                            .buttonStyle(.bordered)
                            .disabled(isSubmitting || serverInput.isEmpty || emailInput.isEmpty || passwordInput.count < 6)
                        }
                        .font(.system(size: 12))
                    } label: {
                        Text(l10n.orEmailAuth)
                            .font(.system(size: 11.5))
                            .foregroundStyle(.secondary)
                    }
                }
            }

            Divider()

            // Language Selector (System / 中文 / English)
            HStack(spacing: 8) {
                Text(l10n.languageLabel)
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
                Spacer()
                Picker("", selection: $store.language) {
                    ForEach(AppLanguage.allCases) { lang in
                        Text(lang.displayName(in: store.language)).tag(lang)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(width: 210)
            }
        }
        .padding(16)
        .frame(width: 326)
        .onAppear {
            serverInput = store.serverURL.isEmpty ? AppStore.defaultServerURL : store.serverURL
            emailInput = store.accountEmail
        }
    }

    private var statusColor: Color {
        switch store.syncState {
        case .synced: return .green
        case .syncing: return .orange
        case .error: return .red
        case .localOnly: return .secondary.opacity(0.5)
        }
    }

    private var statusShortText: String {
        switch store.syncState {
        case .synced: return l10n.syncedShort
        case .syncing: return l10n.syncingShort
        case .error: return l10n.syncErrorShort
        case .localOnly: return l10n.notSignedInShort
        }
    }

    private func formatTime(_ date: Date) -> String {
        let fmt = DateFormatter()
        fmt.dateFormat = "HH:mm:ss"
        return fmt.string(from: date)
    }

    private func submitEmailAuth() {
        errorMessage = ""
        isSubmitting = true
        let srv = serverInput.isEmpty ? AppStore.defaultServerURL : serverInput
        Task {
            do {
                if isRegisterMode {
                    try await store.register(server: srv, email: emailInput, password: passwordInput)
                } else {
                    try await store.login(server: srv, email: emailInput, password: passwordInput)
                }
                passwordInput = ""
            } catch {
                errorMessage = error.localizedDescription
            }
            isSubmitting = false
        }
    }
}
