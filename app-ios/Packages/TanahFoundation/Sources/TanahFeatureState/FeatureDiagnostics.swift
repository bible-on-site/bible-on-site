import TanahPlatform

enum FeatureDiagnostics {
    static func logFailure(
        _ error: Error,
        logger: DiagnosticLogger,
        component: String,
        action: String,
        detail: String
    ) {
        guard
            let event = try? DiagnosticEvent.forError(
                severity: .warning,
                component: component,
                action: action,
                detail: detail,
                error: error
            )
        else {
            return
        }
        logger.log(event: event)
    }

    static func log(
        logger: DiagnosticLogger,
        severity: DiagnosticSeverity,
        component: String,
        action: String,
        detail: String
    ) {
        guard
            let event = try? DiagnosticEvent(
                severity: severity,
                component: component,
                action: action,
                detail: detail
            )
        else {
            return
        }
        logger.log(event: event)
    }
}
