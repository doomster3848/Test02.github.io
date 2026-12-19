import { buildTable, derivedId, display, parseCell, pivot, type Column, type DataType, type Layout, type Sort } from './core';
import { classifier, levels, type Applied } from './rules';
import { openSource, scanSheet, type Source } from './source';

let source:Source;
let sheet:Awaited<ReturnType<typeof scanSheet>>;
let table:ReturnType<typeof buildTable>;
type Job =
  | {kind:'open';file:File}
  | {kind:'scan';index:number;header:number;selected?:number[]}
  | {kind:'types';names:string[];chosen:Record<number,DataType>}
  | {kind:'preview';c:number;type:DataType;onlyFail:boolean}
  | {kind:'values';c:number}
  | {kind:'pivot';layout:Layout;rowSort:Sort;colSort:Sort;applied:Applied[]};

export async function run(job:Job,progress:(stage:string,percent:number)=>void){
  switch(job.kind){
    case 'open':
      source=await openSource(job.file,progress);
      if(!source.names.length)throw new Error('시트가 없습니다.');
      return source.names;
    case 'scan':{
      if(table){table.data=[];table.rows=[];table.columns.clear();}
      if(sheet){sheet.data=[];sheet.lines=[];}
      sheet=await scanSheet(source,job.index,job.header,job.selected,progress);
      const {labels,header,count,choose}=sheet;
      return {labels:labels.map(display),header,count,choose};
    }
    case 'types':{
      table=buildTable(sheet.data,0,job.names,c=>job.chosen[c]??'auto',true,
        done=>progress('타입 분석',Math.floor(100*done/job.names.length)),true);
      return table.profile;
    }
    case 'preview':{
      const {c,onlyFail}=job;
      const type=job.type==='auto'?table.profile[c].detected:job.type;
      const counts={value:0,empty:0,null:0,na:0,fail:0};
      const shown=[];
      for(const i of table.rows){
        const raw=sheet.data[i][c],cell=parseCell(raw,type);
        counts[cell.kind]++;
        if(shown.length<300&&(!onlyFail||cell.kind==='fail'))shown.push({cell,line:sheet.lines[i],raw:display(raw)});
      }
      return {counts,shown};
    }
    case 'values':return sheet.data.map(r=>display(r[job.c]));
    case 'pivot':{
      const {layout,applied,rowSort,colSort}=job;
      const needed=new Set([...layout.rows,...layout.cols,...layout.values,...layout.filters].map(s=>s.id));
      const columns=new Map<number,Column>();
      for(const [id,col] of table.columns){
        if(needed.has(id))columns.set(id,{...col,cells:sheet.data.map(row=>parseCell(row[id],col.type))});
      }
      for(const {source,scheme} of applied){
        const rule=classifier(scheme);
        const from=table.columns.get(source)!;
        levels.forEach((level,j)=>{
          const id=derivedId(source,j);
          if(!needed.has(id))return;
          columns.set(id,{id,type:'string',name:`${from.name} · ${level}`,cells:sheet.data.map(row=>{
            const text=rule.categories(rule.match(parseCell(row[source],from.type).text))[j];
            return {kind:'value',text,v:text};
          })});
        });
      }
      progress('크로스테이블 집계',0);
      return pivot({...table,columns},layout,rowSort,colSort);
    }
  }
}
export type RequestJob=Job;
export type Result=Awaited<ReturnType<typeof run>>;
if(typeof self!=='undefined'&&'importScripts' in self){
  let queue=Promise.resolve();
  self.onmessage=({data:{id,job}}:MessageEvent<{id:number;job:Job}>)=>{
    queue=queue.then(async()=>{
      try{
        const result=await run(job,(stage,percent)=>self.postMessage({id,stage,percent}));
        self.postMessage({id,result});
      }catch(error){
        self.postMessage({id,error:error instanceof Error?error.message:'처리 실패'});
      }
    });
  };
}
