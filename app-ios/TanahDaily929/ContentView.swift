import SwiftUI
import TanahFeatureState

struct ContentView: View {
    @StateObject private var viewModel = ShellViewModel.production()
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            if viewModel.startupComplete {
                AdaptiveShellView(viewModel: viewModel)
            } else {
                StartupLoadingView()
            }
        }
        .onAppear {
            viewModel.start()
        }
        .onOpenURL { url in
            viewModel.handleOpenURL(url)
        }
        .onChange(of: scenePhase) { phase in
            viewModel.scenePhaseDidChange(isActive: phase == .active)
        }
    }
}

struct AdaptiveShellView: View {
    @ObservedObject var viewModel: ShellViewModel
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    var body: some View {
        if horizontalSizeClass == .regular {
            if #available(iOS 16.0, *) {
                RegularSplitShellView(viewModel: viewModel)
            } else {
                CompactShellView(viewModel: viewModel)
            }
        } else {
            CompactShellView(viewModel: viewModel)
        }
    }
}

struct CompactShellView: View {
    @ObservedObject var viewModel: ShellViewModel

    var body: some View {
        ShellNavigationController(
            model: viewModel,
            rootContent: AnyView(HomeView(viewModel: viewModel))
        )
        .ignoresSafeArea(.keyboard)
    }
}

private enum ShellSidebarItem: Hashable {
    case home
    case search
    case calendar
    case parashaList
    case masora
    case moadim
    case tanahpedia
    case authors
    case dailyBulletin
    case contact
    case donations
    case terms

    init?(route: ShellRoute) {
        if let readerItem = Self.readerItem(route: route) {
            self = readerItem
            return
        }
        if let learningItem = Self.learningItem(route: route) {
            self = learningItem
            return
        }
        guard let applicationItem = Self.applicationItem(route: route) else {
            return nil
        }
        self = applicationItem
    }

    private static func readerItem(route: ShellRoute) -> Self? {
        switch route {
        case .calendarReader: return .calendar
        case .parashaReader: return .parashaList
        case .masoraReader: return .masora
        case .moedReader: return .moadim
        default: return nil
        }
    }

    private static func learningItem(route: ShellRoute) -> Self? {
        switch route {
        case .search: return .search
        case .calendar: return .calendar
        case .parashaList: return .parashaList
        case .masora: return .masora
        case .moadim: return .moadim
        case .tanahpedia: return .tanahpedia
        default: return nil
        }
    }

    private static func applicationItem(route: ShellRoute) -> Self? {
        switch route {
        case .authors: return .authors
        case .dailyBulletin: return .dailyBulletin
        case .contact: return .contact
        case .donations: return .donations
        case .terms: return .terms
        default: return nil
        }
    }

    var route: ShellRoute? {
        learningRoute ?? applicationRoute
    }

    private var learningRoute: ShellRoute? {
        switch self {
        case .search: return .search
        case .calendar: return .calendar
        case .parashaList: return .parashaList
        case .masora: return .masora
        case .moadim: return .moadim
        case .tanahpedia: return .tanahpedia
        default: return nil
        }
    }

    private var applicationRoute: ShellRoute? {
        switch self {
        case .authors: return .authors
        case .dailyBulletin: return .dailyBulletin
        case .contact: return .contact
        case .donations: return .donations
        case .terms: return .terms
        default: return nil
        }
    }
}

@available(iOS 16.0, *)
struct RegularSplitShellView: View {
    @ObservedObject var viewModel: ShellViewModel
    @State private var columnVisibility: NavigationSplitViewVisibility = .automatic

    var body: some View {
        NavigationSplitView(columnVisibility: $columnVisibility) {
            ShellSidebarView(viewModel: viewModel)
        } detail: {
            detailContent
        }
        .accessibilityIdentifier("AdaptiveSplitShell")
    }

    @ViewBuilder
    private var detailContent: some View {
        Group {
            if let route = viewModel.navigationPath.last {
                destinationDetail(route: route)
            } else {
                homeDetail
            }
        }
        .task(id: viewModel.navigationPath) {
            viewModel.navigationPresentationDidSettle()
        }
    }

    private var homeDetail: some View {
        HomeView(viewModel: viewModel)
            .navigationTitle("על הפרק")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button {
                        viewModel.activate(route: .preferences)
                    } label: {
                        Image(systemName: "gearshape")
                    }
                    .accessibilityLabel("העדפות")
                    .accessibilityIdentifier("HomePreferences")
                }
            }
    }

    private func destinationDetail(route: ShellRoute) -> some View {
        ShellDestinationView(route: route, viewModel: viewModel)
            .navigationTitle(route.navigationTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Button {
                        viewModel.goBack()
                    } label: {
                        Image(systemName: "chevron.backward")
                    }
                    .accessibilityLabel("חזרה")
                    .accessibilityIdentifier("TopBarBackButton")
                }
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button {
                        viewModel.goHome()
                    } label: {
                        Image(systemName: "house")
                    }
                    .accessibilityLabel("מסך הבית")
                    .accessibilityIdentifier("TopBarHomeButton")
                }
            }
    }
}

@available(iOS 16.0, *)
struct ShellSidebarView: View {
    @ObservedObject var viewModel: ShellViewModel

    private var currentItem: ShellSidebarItem? {
        guard let route = viewModel.navigationPath.last else {
            return .home
        }
        return ShellSidebarItem(route: route)
    }

    private var selection: Binding<ShellSidebarItem?> {
        Binding(
            get: { currentItem },
            set: { item in
                guard let item else {
                    return
                }
                select(item)
            }
        )
    }

    var body: some View {
        List(selection: selection) {
            row(.home, title: "בית", systemImage: "house")
            row(.search, title: "חיפוש", systemImage: "magnifyingglass")
            Section("לימוד") {
                row(.calendar, title: "לוח שנה", systemImage: "calendar")
                row(.parashaList, title: "פרשה על הפרק", systemImage: "book")
                if viewModel.preferencesSnapshot.masoraMenuEnabled {
                    row(.masora, title: "מסורה על הפרק", systemImage: "book.closed")
                }
                row(.moadim, title: "מועדים על הפרק", systemImage: "calendar.badge.clock")
                row(.tanahpedia, title: "תנכפדיה", systemImage: "text.book.closed")
            }
            Section("האפליקציה") {
                row(.authors, title: "הרבנים הכותבים", systemImage: "person.2")
                row(.dailyBulletin, title: "עלון יומי", systemImage: "doc.plaintext")
                row(.contact, title: "יצירת קשר", systemImage: "envelope")
                row(.donations, title: "תרומות", systemImage: "heart")
                row(.terms, title: "תנאי שימוש ופרטיות", systemImage: "doc.text")
            }
        }
        .navigationTitle("תנ\"ך על הפרק")
        .accessibilityIdentifier("ShellSidebar")
    }

    private func select(_ item: ShellSidebarItem) {
        if item == .home {
            viewModel.goHome()
        } else if let route = item.route {
            viewModel.activateRoot(route: route)
        }
    }

    private func row(_ item: ShellSidebarItem, title: String, systemImage: String) -> some View {
        Button {
            select(item)
        } label: {
            Label(title, systemImage: systemImage)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(currentItem == item ? Color.accentColor : Color.primary)
        .tag(item)
    }
}

struct StartupLoadingView: View {
    var body: some View {
        ZStack {
            HomeColors.blue.ignoresSafeArea()
            VStack(spacing: 18) {
                Image(systemName: "book")
                    .font(.system(size: 54, weight: .semibold))
                    .foregroundStyle(Color.white)
                    .frame(width: 96, height: 96)
                    .background(Color.white.opacity(0.14))
                    .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                    .rotationEffect(.degrees(-8))
                    .accessibilityHidden(true)
                Text("תנ\"ך על הפרק")
                    .font(.largeTitle.weight(.bold))
                    .foregroundStyle(Color.white)
                Text("לימוד יומי")
                    .font(.body)
                    .foregroundStyle(Color.white.opacity(0.82))
                Text("מתחבר לפרק...")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.white)
                    .padding(.top, 12)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("מתחבר לפרק")
    }
}
