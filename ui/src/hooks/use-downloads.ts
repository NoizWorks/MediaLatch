import {useEffect,useState} from "react"
import {createDownloads} from "@/core/downloads.js"
import {getEnv} from "@/lib/env"

/** One live queue per page: search, counts and actions share the same snapshot. */
export function useDownloads() {
  const [controller,setController]=useState<ReturnType<typeof createDownloads>|null>(null)
  useEffect(()=>{const c=createDownloads({chrome:getEnv().chrome});setController(c);void c.load();return ()=>c.dispose()},[])
  return controller
}
