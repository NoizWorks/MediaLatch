import {createRoot} from "react-dom/client"
import {lazy,Suspense} from "react"
import "@/index.css"
import {ImagePreview} from "@/components/app/image-preview"
import {I18nProvider} from "@/hooks/use-i18n"
import {createLanguage} from "@/core/language.js"
import {useStore} from "@/hooks/use-store"
import {useTheme} from "@/hooks/use-theme"
import {getEnv} from "@/lib/env"
const env=getEnv(),language=createLanguage({chrome:env.chrome,navigator:env.navigator}),token=location.hash.slice(1)
const InPagePostModal=lazy(()=>import("@/components/app/posting-panel").then(m=>({default:m.InPagePostModal})))
const FindOriginalFrame=lazy(()=>import("@/components/app/find-original-frame").then(m=>({default:m.FindOriginalFrame})))
const initialTheme={theme:document.documentElement.dataset.theme||"obsidian"}
const NO_THEME={getState:()=>initialTheme,subscribe:()=>()=>{}}
document.documentElement.dataset.embedded="true"
if(token.startsWith("post:"))document.documentElement.dataset.embeddedPost="true"
// The host fades out with the window: closing starts both exits; the host's finish restores page scroll and focus.
function PreviewPage(){const theme=useTheme(),themeState=useStore((theme?theme.store:NO_THEME) as {getState:()=>{theme:string};subscribe:(listener:()=>void)=>()=>void});if(token.startsWith("post:"))return <Suspense fallback={null}><InPagePostModal token={token.slice(5)} theme={themeState.theme}/></Suspense>;if(token.startsWith("find:"))return <Suspense fallback={null}><FindOriginalFrame token={token.slice(5)}/></Suspense>;return <ImagePreview token={token} filename="" onClosing={()=>{parent.postMessage({action:"MEDIALATCH_VIEWER_CLOSE",token},"*");void env.chrome.runtime.sendMessage({action:"IMAGE_PREVIEW_CLOSE",token}).catch(()=>{})}} onClose={()=>{}}/>}
createRoot(document.getElementById('root')!).render(<I18nProvider language={language} titleKey={token.startsWith("find:")?"mediaTools.find":"viewer.title"}><PreviewPage/></I18nProvider>)
