// s1465: hour 16 joins rust+chew (probed winnable, see STATE.md). s1209: the night packs, ported from core/levels.gd with_night (engine s385, tables
// measured s379-s384). n <= 0 returns the hour data untouched: night 0 is byte-identical.
// Rust knob scales PLAIN beetles' rust clocks (entries of length <= 3 with 0 < rt < 900);
// chew knob scales chewer bite intervals (length >= 5). Position extras append plain
// beetles [gear, PI, 14 * 0.9^n] AFTER the clock scaling, each extra carrying its own
// measured dose, so the rust knob never compounds on top of it (engine s386). Chewer
// extras append [gear, 0, 999, 0, bite]. Hour thirteen's wind guard (engine s709) is NOT
// ported here: it needs a mid-climb chewer spawn the canvas sim does not have yet.
(function(root){
'use strict';
const T={rust:{2:0.98,5:0.9,6:0.9,9:0.9,10:0.9,11:0.9,12:0.9,13:0.98,14:0.9,15:0.9,16:0.9},
 chew:{5:0.9,6:0.9,9:0.9,10:0.9,16:0.9},
 pos:{1:[0,1,3,4,9,10],3:[0,3,4,5,6,7,8],4:[0,6,8,9],5:[0],6:[6]},
 chewer:{7:[5,1.6],8:[8,0.8]}};
function pack(hi,n){
 const h=root.MS_HOURS[hi-1];
 if(!h||!(n>0))return h;
 const lv=JSON.parse(JSON.stringify(h));
 const scale=Math.pow(0.9,n);
 const rn=T.rust[hi]||1.0;
 if(rn<1.0){const rs=Math.pow(rn,n);for(const b of lv.beetles){if(b.length<=3&&b[2]>0&&b[2]<900)b[2]=b[2]*rs;}}
 const ch=T.chew[hi]||1.0;
 if(ch<1.0){const cs=Math.pow(ch,n);for(const b of lv.beetles){if(b.length>=5)b[4]=b[4]*cs;}}
 for(const g of(T.pos[hi]||[]))lv.beetles.push([g,Math.PI,14.0*scale]);
 const cw=T.chewer[hi];
 if(cw)lv.beetles.push([cw[0],0.0,999.0,0.0,cw[1]]);
 return lv;
}
root.MSNIGHT=T;root.MSNIGHT_PACK=pack;
if(typeof module!=='undefined'&&module.exports)module.exports={MS_NIGHT:T,msnightPack:pack};
})(typeof window!=='undefined'?window:globalThis);
