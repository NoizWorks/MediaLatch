import {useEffect,useState} from "react"
import {createCloud} from "@/core/cloud.js"
import {getEnv} from "@/lib/env"

/** One cloud-destination controller per page: the Storage section, the Saving chooser and the toolbar popup read the same worker state. */
export function useCloud() {
  const [controller,setController]=useState<ReturnType<typeof createCloud>|null>(null)
  useEffect(()=>{const c=createCloud({chrome:getEnv().chrome});setController(c);void c.load().then(()=>c.refreshChannels());return ()=>c.dispose()},[])
  return controller
}
