import SwiftUI
import UIKit
import WebKit

@main
struct ShtrihApp: App {
    var body: some Scene {
        WindowGroup {
            LessonWindow()
                .tint(Color(red: 0.1, green: 0.33, blue: 0.24))
        }
    }
}

struct LessonWindow: View {
    @State private var school = SchoolSite.home
    @State private var editing = false
    @State private var value = ""
    @State private var session = UUID()
    @State private var inLesson = false

    var body: some View {
        VStack(spacing: 0) {
            if !inLesson {
                HStack(spacing: 10) {
                    Image(systemName: "pencil.tip").accessibilityHidden(true)
                    Text(school.label).font(.subheadline.weight(.medium)).lineLimit(1)
                    Spacer()
                    Button {
                        value = ""
                        editing = true
                    } label: {
                        Label("Открыть ссылку", systemImage: "link")
                            .font(.subheadline.weight(.semibold))
                            .frame(minHeight: 44)
                    }
                    .keyboardShortcut("l", modifiers: [.command])
                }
                .padding(.horizontal, 18)
            }
            LessonPage(site: school, inLesson: $inLesson)
                .id(session)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .sheet(isPresented: $editing) {
            NavigationStack {
                Form {
                    Section {
                        TextField("https://shtrih.space/…", text: $value)
                            .textContentType(.URL)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .submitLabel(.go)
                            .onSubmit { open() }
                    } header: {
                        Text("Ссылка на урок или приглашение")
                    } footer: {
                        Text("Вставьте ссылку с shtrih.space или локальный HTTPS-адрес из окна «Подключить iPad» на вашем Mac.")
                    }
                    Section {
                        Button("Открыть ссылку") { open() }
                            .disabled(SchoolSite(value) == nil)
                        Button("Перейти на shtrih.space") {
                            value = SchoolSite.home.origin.absoluteString
                            open()
                        }
                    } footer: {
                        Text("Текущая страница закроется. Если звонок идёт на ноутбуке, используйте ссылку «Только доска».")
                    }
                }
                .navigationTitle("Штрих")
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Отмена") { editing = false }
                    }
                }
            }
            .presentationDetents([.medium, .large])
        }
    }

    private func open() {
        guard let address = SchoolSite(value) else { return }
        school = address
        inLesson = false
        session = UUID()
        value = ""
        editing = false
    }
}

struct LessonPage: UIViewControllerRepresentable {
    let site: SchoolSite
    @Binding var inLesson: Bool
    func makeUIViewController(context: Context) -> LessonController {
        let controller = LessonController(site: site)
        controller.lessonStateChanged = { active in
            if inLesson != active { inLesson = active }
        }
        return controller
    }
    func updateUIViewController(_ controller: LessonController, context: Context) {}
    static func dismantleUIViewController(_ controller: LessonController, coordinator: ()) {
        controller.lessonStateChanged = nil
        controller.closeLesson()
    }
}

@MainActor
final class LessonController: UIViewController, UIPencilInteractionDelegate {
    let browser: ClassroomBrowser
    private var surface: InkSurface?
    var lessonStateChanged: ((Bool) -> Void)?
    private var locationObservation: NSKeyValueObservation?
    init(site: SchoolSite) {
        browser = ClassroomBrowser(site: site)
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { return nil }

    override func loadView() {
        let root = UIView()
        root.backgroundColor = .systemBackground
        root.addSubview(browser.web)
        surface = InkSurface(browser: browser, in: root)
        view = root
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        browser.web.frame = view.bounds
        surface?.resize()
    }

    func closeLesson() {
        locationObservation?.invalidate()
        surface?.detach()
        browser.onInk = nil
        browser.onPageExit = nil
        browser.web.stopLoading()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        browser.web.scrollView.contentInsetAdjustmentBehavior = .never
        browser.web.scrollView.bounces = false
        // Next.js also changes routes without a full navigation. Keep the same web
        // view and call alive when the link button disappears on the lesson screen.
        locationObservation = browser.web.observe(\.url, options: [.initial, .new]) { [weak self] _, _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.surface?.checkPage()
                self.lessonStateChanged?(self.browser.site.lessonMode(self.browser.web.url) != nil)
            }
        }
        // UIKit supplies both the Pencil gesture and the corresponding system preference.
        view.addInteraction(UIPencilInteraction(delegate: self))
        browser.showFile = { [weak self] url in
            guard let self else { return }
            let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            share.popoverPresentationController?.sourceView = self.view
            share.popoverPresentationController?.sourceRect = CGRect(
                x: self.view.bounds.midX, y: self.view.bounds.midY, width: 1, height: 1
            )
            share.completionWithItemsHandler = { _, _, _, _ in
                try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
            }
            self.present(share, animated: true)
        }
        browser.problem = { [weak self] message in
            guard let self, self.presentedViewController == nil else { return }
            let alert = UIAlertController(title: "Штрих", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Закрыть", style: .cancel))
            alert.addAction(UIAlertAction(title: "Повторить", style: .default) { [weak self] _ in
                self?.browser.load()
            })
            self.present(alert, animated: true)
        }
        browser.load()
    }

    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
        performTool(UIPencilInteraction.preferredTapAction, at: tap.hoverPose?.location)
    }

    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
        guard squeeze.phase == .ended else { return }
        performTool(UIPencilInteraction.preferredSqueezeAction, at: squeeze.hoverPose?.location)
    }

    private func performTool(_ setting: UIPencilPreferredAction, at position: CGPoint?) {
        let shortcut: BoardShortcut
        switch setting {
        case .switchEraser: shortcut = .eraser
        case .switchPrevious: shortcut = .previous
        case .showColorPalette: shortcut = .colors
        case .showInkAttributes: shortcut = .ink
        case .showContextualPalette: shortcut = .tools
        case .ignore, .runSystemShortcut: return
        @unknown default: return
        }
        browser.send(shortcut, at: position)
    }
}
