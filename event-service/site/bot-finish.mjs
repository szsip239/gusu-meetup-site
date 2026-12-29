// 认领、入城和留影共用持久 botId。随机换衣不消耗这条种子。
export const finishes=['clay','glaze','wood','silk','zisha']

export function finishFor(botId){
  const id=String(botId)
  let seed=2166136261
  for(let i=0;i<id.length;i++)seed=Math.imul(seed^id.charCodeAt(i),16777619)
  return {finish:finishes[(seed>>>0)%finishes.length],finishSeed:seed>>>8&255}
}

export function dressFinish(appearance,botId){
  return {...finishFor(botId),...appearance}
}

// 高字节是材质号，低字节是同种材料中的纹路变化。零留给非角色部件。
export function finishCode(a){
  return (1+finishes.indexOf(a.finish??'glaze'))*256+(a.finishSeed??128)
}
