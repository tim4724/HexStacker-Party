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
    private static let flushTimeout: DispatchTimeInterval = .milliseconds(500)

    func open(_ url: URL) {
        close()
        let task = session.webSocketTask(with: url)
        unsent = DispatchGroup()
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

    /// Detach immediately. Cancelling before send completes can discard the
    /// last frame (including close_room). Wait off main, bounded in case the
    /// link is dead, and only for writes belonging to this socket.
    func close() {
        guard let task else { return }
        self.task = nil
        if unsent.wait(timeout: .now()) == .success {
            task.cancel(with: .goingAway, reason: nil)
            return
        }
        DispatchQueue.global(qos: .userInitiated).async { [unsent] in
            _ = unsent.wait(timeout: .now() + Self.flushTimeout)
            task.cancel(with: .goingAway, reason: nil)
        }
    }

    /// For a process about to end: waits until every frame was written.
    func flush() { _ = unsent.wait(timeout: .now() + Self.flushTimeout) }

    /// One message per call is the API's rule, so every message arms the next.
    private func receive(on task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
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
