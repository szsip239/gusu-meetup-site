export const glazes={celadon:'#99c9c2',lotus:'#e7aeb5'}
export const names={celadon:'青瓷',lotus:'粉釉'}

// v1 旧记录沿用乙款原来的映射，只在读取造型时归并。
const tone={celadon:'celadon',ivory:'celadon',mist:'celadon',lotus:'lotus',ochre:'lotus'}
export const baseTone=id=>tone[id]
export const ceramic=look=>({...look,accent:baseTone(look.accent)})

// b1cbf16 和 fd3a72a 的实例层仍按旧方案键查色。三键都指向同一份乙釉。
const mapped=Object.fromEntries(Object.entries(tone).map(([id,key])=>[id,glazes[key]]))
export const palettes={A:mapped,B:mapped,C:mapped}
