import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../data'

interface Message { text: string; link?: { orderId: string }; error?: boolean }
/** Runs an action, then says what happened (or what went wrong). */
type Run = <T>(action: () => Promise<T>, done?: (result: T) => Omit<Message, 'error'>) => Promise<T | undefined>

const Feedback = createContext<Run>(async () => undefined)
export const useRun = () => useContext(Feedback)

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<Message | null>(null)
  const navigate = useNavigate()

  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => setMessage(null), 10_000)
    return () => clearTimeout(t)
  }, [message])

  const run: Run = async (action, done) => {
    try {
      const result = await action()
      setMessage(done ? done(result) : null)
      return result
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : 'Something went wrong.', error: true })
      return undefined
    }
  }

  const link = message?.link
  return (
    <Feedback value={run}>
      {children}
      <div role="status" className="toast-area">
        {message && (
          <div className="toast">
            <span>{message.text}</span>
            {link && <button onClick={() => { setMessage(null); navigate(`/orders/${link.orderId}`) }}>Show order</button>}
            {!message.error && <button onClick={() => run(() => api.undo())}>Undo</button>}
            <button onClick={() => setMessage(null)} aria-label="Dismiss">×</button>
          </div>
        )}
      </div>
    </Feedback>
  )
}
