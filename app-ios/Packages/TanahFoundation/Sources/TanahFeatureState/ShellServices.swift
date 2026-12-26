import TanahPlatform

public struct ShellServices: Sendable {
    public let startupCoordinator: StartupCoordinator
    public let navigationCoordinator: ShellNavigationCoordinator
    public let homeModel: HomeModel
    public let starterService: StarterSnapshotService
    public let moadimService: MoadimCatalogService
    public let articleDetailLoader: ArticleDetailLoader
    public let catalogService: PerekCatalogService
    public let searchService: SearchService
    public let restorationController: RouteRestorationController
    public let recoveryCoordinator: ConnectivityRecoveryCoordinator
    public let connectivityMonitor: NetworkConnectivityMonitor
    public let hebrewClock: JerusalemHebrewClock
    public let preferences: ShellPreferences
    public let dailyReminderCoordinator: DailyPerekReminderCoordinator?

    public init(
        startupCoordinator: StartupCoordinator,
        navigationCoordinator: ShellNavigationCoordinator,
        homeModel: HomeModel,
        starterService: StarterSnapshotService,
        moadimService: MoadimCatalogService,
        articleDetailLoader: ArticleDetailLoader,
        catalogService: PerekCatalogService,
        restorationController: RouteRestorationController,
        recoveryCoordinator: ConnectivityRecoveryCoordinator,
        connectivityMonitor: NetworkConnectivityMonitor,
        hebrewClock: JerusalemHebrewClock,
        preferences: ShellPreferences,
        dailyReminderCoordinator: DailyPerekReminderCoordinator? = nil
    ) {
        self.startupCoordinator = startupCoordinator
        self.navigationCoordinator = navigationCoordinator
        self.homeModel = homeModel
        self.starterService = starterService
        self.moadimService = moadimService
        self.articleDetailLoader = articleDetailLoader
        self.catalogService = catalogService
        searchService = SearchService(catalogService: catalogService)
        self.restorationController = restorationController
        self.recoveryCoordinator = recoveryCoordinator
        self.connectivityMonitor = connectivityMonitor
        self.hebrewClock = hebrewClock
        self.preferences = preferences
        self.dailyReminderCoordinator = dailyReminderCoordinator
    }
}
