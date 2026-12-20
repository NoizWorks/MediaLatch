import { memo, useId, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Segmented } from '@/components/ui/segmented'
import type { createStatistics } from '@/core/statistics.js'
import { activityBuckets } from '@/core/activity.js'
import { smoothPath } from '@/core/chart-path.js'
import { formatBytes } from '@/core/present.js'
import { useI18n } from '@/hooks/use-i18n'

type StatisticsState=ReturnType<ReturnType<typeof createStatistics>['store']['getState']>
export const ActivityPanel=memo(function ActivityPanel({ activity, status, enabled, site, totalSaved }: Pick<StatisticsState,'activity'|'status'|'enabled'|'site'> & {totalSaved:number}) {
  const {t,lang,locale}=useI18n(),id=useId()
  const [period,setPeriod]=useState('7d'),[selected,setSelected]=useState<number|null>(null)
  const points=useRef<(SVGGElement|null)[]>([])
  const buckets=useMemo(()=>activityBuckets(activity,period,Date.now(),site),[activity,period,site])
  const total=buckets.reduce((n,b)=>n+b.count,0),latest=buckets.reduce((n,b,i)=>b.count>0?i:n,buckets.length-1),index=Math.min(selected ?? latest,buckets.length-1),active=buckets[index]
  const date=useMemo(()=>new Intl.DateTimeFormat(locale,period==='24h'?{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short'}:{month:'short',day:'numeric'}),[locale,period])
  const compactDate=useMemo(()=>period==='24h'?new Intl.DateTimeFormat(locale,{hour:'2-digit',minute:'2-digit'}):date,[locale,period,date])
  const bucketVolume=(b:typeof active)=>b.count>0 && b.known===0?t('stats.size.unknown'):`${b.known<b.count?'≥ ':''}${formatBytes(b.bytes,lang)}`
  const summary=(b:typeof active)=>`${date.format(b.start)} · ${t('activity.saved',{n:b.count})} · ${bucketVolume(b)}`
  const peakBytes=Math.max(...buckets.map(b=>b.bytes)),maximum=Math.max(1,peakBytes),x=(i:number)=>20+i*560/(buckets.length-1),y=(bytes:number)=>148-bytes/maximum*136
  const line=(field:'bytes'|'videoBytes')=>smoothPath(buckets.map((b,i)=>[x(i),y(b[field])]),148)
  const hasKnownBytes=buckets.some(b=>b.known>0)
  const peakValue=total>0 && !hasKnownBytes?t('stats.size.unknown'):`${buckets.some(b=>b.known<b.count)?'≥ ':''}${formatBytes(peakBytes,lang)}`
  const peak=t('activity.scale',{size:peakValue})
  const empty=!enabled?'statistics.disabled':status==='error'?'results.error':status==='loading'?'stats.loading':!total?'activity.empty':''
  const compactEmpty=empty==='activity.empty'&&totalSaved>0
  return <section className={`@container/activity min-w-0 px-4 ${compactEmpty?'py-1.5':'py-2'}`} data-slot="activity-panel" aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`}>
    <div className="ml-activity-header">
      <h3 id={`${id}-title`} className="min-w-0 text-sm font-semibold">{t('activity.title')}</h3>
      {!empty?<><div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground" data-slot="activity-legend"><span title={t('stats.volume')}><i className="bg-ring" data-series="total"/>{t('stats.volume')}</span><span title={t('overview.videos')}><i className="bg-(--activity-video)" data-series="video"/>{t('stats.type.video')}</span></div>
      <div className="ml-activity-readouts min-w-0 max-w-full">
        <p className="ml-sub ml-activity-readout max-w-full" data-slot="activity-readout" aria-live="polite" aria-label={summary(active)} title={summary(active)}>{compactDate.format(active.start)} · {bucketVolume(active)}</p>
        <span className="ml-activity-peak max-w-full" data-slot="activity-peak">{peak}</span>
      </div></>:null}
      <Segmented role="group" aria-label={t('activity.period')} className="ml-sub ml-auto flex shrink-0 rounded-lg p-0.5">
        {['24h','7d','30d'].map(value=><Button key={value} type="button" size="xs" variant="ghost" aria-pressed={period===value} onClick={()=>{setPeriod(value);setSelected(null)}}>{t('activity.'+value)}</Button>)}
      </Segmented>
    </div>
    <p id={`${id}-hint`} className="sr-only">{t('activity.hint')}{buckets.some(b=>b.known<b.count)?' · '+t('activity.partial'):''}</p>
    {empty?<p key={empty} data-slot="activity-empty" className={`${compactEmpty?'mt-1':'mt-3'} text-sm text-muted-foreground`} role="status">{t(empty)}</p>:<>
      <div key={period} className="ml-activity-canvas" data-slot="activity-canvas">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2" data-slot="activity-plot">
      <div data-slot="activity-y-axis" aria-hidden="true" className="relative w-14 text-right text-[10px] leading-3 text-muted-foreground tabular-nums">{(peakBytes?[1,2/3,1/3,0]:[0]).map(fraction=><span key={fraction} className="absolute inset-x-0 -translate-y-1/2 whitespace-nowrap" style={{top:`${y(peakBytes*fraction)/160*100}%`}}>{formatBytes(peakBytes*fraction,lang)}</span>)}</div>
      <svg viewBox="0 0 600 160" className="ml-activity-chart" role="group" aria-label={t('activity.chart')} onMouseLeave={e=>{if(!e.currentTarget.contains(e.currentTarget.ownerDocument.activeElement))setSelected(null)}} onBlurCapture={e=>{if(!e.currentTarget.contains(e.relatedTarget))setSelected(null)}}>
        <defs><linearGradient id={`${id}-area`} x1="0" y1="0" x2="0" y2="1"><stop stopColor="var(--bar-from)" stopOpacity=".26"/><stop offset="1" stopColor="var(--bar-from)" stopOpacity="0"/></linearGradient><linearGradient id={`${id}-video`} x1="0" y1="0" x2="0" y2="1"><stop stopColor="var(--activity-video)" stopOpacity=".16"/><stop offset="1" stopColor="var(--activity-video)" stopOpacity="0"/></linearGradient></defs>
        {[12,57,103,148].map(v=><line key={v} x1="20" x2="580" y1={v} y2={v} className="ml-activity-grid"/>)}
        <path d={`${line('bytes')} L580,148 L20,148 Z`} fill={`url(#${id}-area)`}/>
        <path d={`${line('videoBytes')} L580,148 L20,148 Z`} fill={`url(#${id}-video)`}/>
        <path d={line('bytes')} fill="none" stroke="var(--ring)" strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" data-series="total"/>
        <path d={line('videoBytes')} fill="none" stroke="var(--activity-video)" strokeWidth="1.8" strokeDasharray="4 3" strokeLinecap="round" vectorEffect="non-scaling-stroke" data-series="video"/>
        <line x1={x(index)} x2={x(index)} y1="8" y2="148" stroke="var(--ring)" strokeOpacity=".5" strokeDasharray="3 4"/>
        {buckets.map((b,i)=><g key={b.start} ref={node=>{points.current[i]=node}} role="button" tabIndex={i===index?0:-1} aria-label={summary(b)} data-slot="activity-point" onClick={()=>setSelected(i)} onMouseEnter={()=>setSelected(i)} onFocus={()=>setSelected(i)} onKeyDown={e=>{
          const next=e.key==='ArrowRight'?Math.min(i+1,buckets.length-1):e.key==='ArrowLeft'?Math.max(0,i-1):e.key==='Home'?0:e.key==='End'?buckets.length-1:null
          if(next!==null){e.preventDefault();setSelected(next);points.current[next]?.focus()}
          if(e.key==='Enter' || e.key===' '){e.preventDefault();setSelected(i)}
        }}>
          <rect x={x(i)-280/(buckets.length-1)} y="0" width={560/(buckets.length-1)} height="160" fill="transparent"/>
          <circle cx={x(i)} cy={y(b.bytes)} r={i===index?4.5:2.5} fill="var(--card)" stroke="var(--ring)" strokeWidth="2"/>
        </g>)}
      </svg>
      <div className="ml-activity-axis col-start-2 grid grid-cols-3 gap-2 text-[11px] tabular-nums text-muted-foreground" data-slot="activity-axis"><span>{compactDate.format(buckets[0].start)}</span><span className="text-center">{compactDate.format(buckets[Math.floor((buckets.length-1)/2)].start)}</span><span className="text-right">{compactDate.format(buckets.at(-1)!.start)}</span></div>
      </div>
      </div>
    </>}
  </section>
})
