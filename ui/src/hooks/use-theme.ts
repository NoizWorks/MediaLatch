import { useEffect, useState } from "react"
import { createTheme } from "@/core/theme.js"
import { createMotion } from "@/core/motion.js"
import { getEnv } from "@/lib/env"

export function useTheme() {
  const [controller, setController] = useState<(ReturnType<typeof createTheme> & { motion: ReturnType<typeof createMotion> }) | null>(null)
  useEffect(() => {
    const env = getEnv()
    const options = { chrome: env.chrome, document: env.window.document }
    const motion = createMotion(options)
    const theme = createTheme(options)
    setController({ ...theme, motion })
    return () => { theme.dispose(); motion.dispose() }
  }, [])
  return controller
}
