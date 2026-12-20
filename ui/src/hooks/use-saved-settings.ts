import {useEffect,useState} from "react"
import {DEFAULTS,PROFILE_STORAGE,cleanHost} from "@/core/settings.js"
import {watchStorage} from "@/core/keys.js"
import {getEnv} from "@/lib/env"

/** Saved preferences only: overview and source shortcuts must never advertise a settings draft as applied. */
export function useSavedSettings() {
  const [values,setValues]=useState<Record<string,any>|null>()
  useEffect(()=>{
    const chrome=getEnv().chrome,defaults={...DEFAULTS,...Object.fromEntries(Object.values(PROFILE_STORAGE).map(key=>[key,null])),saveBackend:'local',notifySuccess:true,noticeCorner:'bottom-right',overviewCompactDownloads:false}
    let stopped=false,revision=0
    const read=async()=>{
      const started=++revision
      try {
        const saved=await chrome.storage.local.get(defaults)
        for(const key of Object.keys(DEFAULTS).filter(k=>k.endsWith('ShareHost')))saved[key]=cleanHost(key,saved[key])
        if(!stopped && started===revision)setValues(saved)
      }catch{if(!stopped && started===revision)setValues(null)}
    }
    const unwatch=watchStorage(chrome,(changes:any,area:string)=>{if(area==='local' && Object.keys(changes).some(k=>Object.hasOwn(defaults,k)))void read()})
    void read()
    return ()=>{stopped=true;unwatch()}
  },[])
  return values
}
