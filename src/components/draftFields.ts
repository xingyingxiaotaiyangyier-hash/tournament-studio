import {useLayoutEffect,useRef} from 'react';
type Values=Record<string,string>;
const editors=new Map<string,(values:Values)=>void>();
export function restoreFields(context:string,values:Values){
  const apply=editors.get(context);
  if(!apply)throw Error('请先打开原编辑位置，并核对比赛或队伍版本。');
  apply(values);
}
export function useDraftFields(context:string,values:Values,apply:(values:Values)=>void){
  const current=useRef({values,apply});
  useLayoutEffect(()=>{current.current={values,apply}});
  useLayoutEffect(()=>{
    editors.set(context,incoming=>{
      const keys=Object.keys(current.current.values);
      if(keys.length!==Object.keys(incoming).length||keys.some(k=>typeof incoming[k]!=='string'))throw Error('表单字段已变化，请手动核对。');
      current.current.apply(incoming);
    });
    return ()=>{editors.delete(context)};
  },[context]);
  return {'data-draft-editor':context,'data-draft-inputs':JSON.stringify(values)};
}
