import FlipBook
import SwiftUI
import TanahFeatureState

extension ReaderFlipBookPageView {
    func deliverPasukLinkCommandIfPossible(proxy: ScrollViewProxy) -> Bool {
        guard pane == .primary,
            isVisible,
            pesukim != nil,
            let command = pasukLinkCommand,
            command.perekID == perekID
        else {
            return false
        }
        guard deliveredPasukLinkCommandSequence != command.sequence else {
            return true
        }
        deliveredPasukLinkCommandSequence = command.sequence
        guard pesukim?.contains(where: { $0.number == command.pasukNumber }) == true else {
            canTrackVisiblePasuk = true
            onPasukLinkCommandDelivered(command)
            return true
        }
        canTrackVisiblePasuk = false
        pasukLinkDelivery = ReaderPasukLinkDelivery(command: command)
        DispatchQueue.main.async {
            issuePasukLinkScroll(proxy: proxy, sequence: command.sequence)
        }
        return true
    }

    func observePasukLinkDelivery(anchor: Int?) -> Bool {
        guard var delivery = pasukLinkDelivery else { return false }
        delivery.observe(anchor: anchor)
        pasukLinkDelivery = delivery
        if delivery.confirmed {
            completePasukLinkDelivery(delivery, confirmed: true)
        }
        return true
    }

    func interruptPasukLinkDeliveryForUserScroll() {
        guard var delivery = pasukLinkDelivery else { return }
        let confirmed = delivery.interruptForUserScroll()
        pasukLinkDelivery = delivery
        completePasukLinkDelivery(delivery, confirmed: confirmed)
    }

    private func issuePasukLinkScroll(proxy: ScrollViewProxy, sequence: Int) {
        guard var delivery = pasukLinkDelivery, delivery.command.sequence == sequence else { return }
        delivery.markScrollIssued()
        pasukLinkDelivery = delivery
        proxy.scrollTo(delivery.command.pasukNumber, anchor: .top)
        schedulePasukLinkVerification(proxy: proxy, sequence: sequence)
    }

    private func schedulePasukLinkVerification(proxy: ScrollViewProxy, sequence: Int) {
        // Frame preferences can confirm earlier; this cadence only detects a
        // scroll that settled somewhere else or never started.
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(300)) {
            verifyPasukLinkDelivery(proxy: proxy, sequence: sequence)
        }
    }

    private func verifyPasukLinkDelivery(proxy: ScrollViewProxy, sequence: Int) {
        guard var delivery = pasukLinkDelivery, delivery.command.sequence == sequence else { return }
        let verification = delivery.verification()
        pasukLinkDelivery = delivery
        switch verification {
        case .confirmed:
            completePasukLinkDelivery(delivery, confirmed: true)
        case .waitingForScrollToSettle:
            schedulePasukLinkVerification(proxy: proxy, sequence: sequence)
        case .retry:
            issuePasukLinkScroll(proxy: proxy, sequence: sequence)
        case .completeUnconfirmed:
            completePasukLinkDelivery(delivery, confirmed: false)
        }
    }

    private func completePasukLinkDelivery(_ delivery: ReaderPasukLinkDelivery, confirmed: Bool) {
        guard pasukLinkDelivery?.command.sequence == delivery.command.sequence else { return }
        pasukLinkDelivery = nil
        canTrackVisiblePasuk = true
        if confirmed {
            onVisiblePasukChange(delivery.command.pasukNumber)
        } else if let observedAnchor = delivery.observedAnchor {
            onVisiblePasukChange(observedAnchor)
        }
        onPasukLinkCommandDelivered(delivery.command)
    }
}
