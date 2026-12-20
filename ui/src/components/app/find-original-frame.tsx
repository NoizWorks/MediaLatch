import {useCallback} from "react"
import {MediaToolsDialog} from "@/components/app/media-tools-dialog"
import {useI18n} from "@/hooks/use-i18n"
import {getEnv} from "@/lib/env"

/** The website receives only the capability and close message. Preview bytes stay in the extension frame. */
export function FindOriginalFrame({token}:{token:string}) {
  const {t}=useI18n()
  const loadPreview=useCallback(async()=>{
    const result=await getEnv().chrome.runtime.sendMessage({action:"MEDIA_SEARCH_GET",token})
    return result?.success&&typeof result.data==="string"?result.data:""
  },[token])
  const close=()=>{
    parent.postMessage({action:"MEDIALATCH_SEARCH_CLOSE",token},"*")
    void getEnv().chrome.runtime.sendMessage({action:"MEDIA_SEARCH_CLOSE",token}).catch(()=>{})
  }
  return <MediaToolsDialog tool="find" file={{id:token,op:token,filename:t("mediaTools.selected")}} opener={null} loadPreview={loadPreview} onClosing={close}/>
}
