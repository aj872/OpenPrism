import { useEffect, useRef, useState } from 'react'

/** Voice input via the browser's Web Speech API (Chrome, Edge, Safari). */
export function useSpeech(onText: (text: string, final: boolean) => void) {
  const Rec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
  const [listening, setListening] = useState(false)
  const rec = useRef<any>(null)
  const cb = useRef(onText)
  cb.current = onText

  useEffect(() => () => rec.current?.abort?.(), [])

  const start = () => {
    if (!Rec) return
    const r = new Rec()
    r.lang = navigator.language || 'en-US'
    r.interimResults = true
    r.continuous = false
    let finalText = ''
    r.onresult = (e: any) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript
        else interim += e.results[i][0].transcript
      }
      cb.current((finalText + interim).trim(), false)
    }
    r.onend = () => { setListening(false); if (finalText.trim()) cb.current(finalText.trim(), true) }
    r.onerror = () => setListening(false)
    rec.current = r
    r.start()
    setListening(true)
  }
  const stop = () => rec.current?.stop()
  return { supported: !!Rec, listening, start, stop }
}
