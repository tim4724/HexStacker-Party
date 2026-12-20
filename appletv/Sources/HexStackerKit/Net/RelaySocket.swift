import Foundation

/// The relay WebSocket and nothing else: what to open and when, what a frame says
/// and what a close code means is all the shared core's. Used and called back on
/// main.
///
/// Opening or closing detaches the socket before it: nothing that one still has
/// to say comes in any more.
final class RelaySocket: NSObject, URLSessionWebSocketDelegate {

    var onOpen: (() -> Void)?
    var onText: ((String) -> Void)?
    /// The close code, 0 when the connection ended without one.
    var onClose: ((Int) -> Void)?

    private lazy var session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
    private var task: URLSessionWebSocketTask?
    private var unsent = DispatchGroup()
    private var finished = DispatchSemaphore(value: 0)

    func open(_ url: URL) {
        close()
        let task = session.webSocketTask(with: url)
        unsent = DispatchGroup()
        finished = DispatchSemaphore(value: 0)
        self.task = task
        task.resume()
        receive(on: task)
    }

    func send(_ text: String) {
        guard let task else { return }
        unsent.enter()
        // A failure needs no report: the socket closes by itself.
        task.send(.string(text)) { [unsent] _ in unsent.leave() }
    }

    /// Only a terminating process waits. A send completion alone can still
    /// leave bytes queued locally. Follow the writes with a WebSocket ping:
    /// the peer answers it or closes first after receiving close_room.
    /// Both waits share one deadline, even when the network is down.
    func close(flushing: Bool = false) {
        guard let task else { return }
        self.task = nil
        defer { task.cancel(with: .goingAway, reason: nil) }
        guard flushing else { return }
        let deadline = DispatchTime.now() + .milliseconds(500)
        guard unsent.wait(timeout: deadline) == .success else { return }
        task.sendPing { [finished] _ in finished.signal() }
        _ = finished.wait(timeout: deadline)
    }

    /// One message per call is the API's rule, so every message arms the next.
    private func receive(on task: URLSessionWebSocketTask) {
        task.receive { [weak self, finished] result in
            // A peer that closed first may never answer the ping. Signal
            // directly here because main can be waiting in close(flushing:).
            if case .failure = result { finished.signal() }
            DispatchQueue.main.async {
                guard let self, self.task === task else { return }
                switch result {
                case .success(.string(let text)): self.onText?(text)
                case .success: break   // the relay sends text only
                case .failure: return self.ended(task)
                }
                self.receive(on: task)
            }
        }
    }

    /// A drop reaches us up to three ways. The first one counts.
    private func ended(_ task: URLSessionTask) {
        guard let current = self.task, current === task else { return }
        self.task = nil
        onClose?(current.closeCode.rawValue)
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                    didOpenWithProtocol protocol: String?) {
        DispatchQueue.main.async {
            if self.task === webSocketTask { self.onOpen?() }
        }
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        DispatchQueue.main.async { self.ended(webSocketTask) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        DispatchQueue.main.async { self.ended(task) }
    }
}
