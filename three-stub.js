// Permissive stand-in for three.js, ONLY for headless UI tests where the CDN is unreachable.
(function(){
  function mk(){
    const f=function(){};
    const p=new Proxy(f,{
      get(t,k){
        if(k===Symbol.toPrimitive)return()=>0;
        if(k==='then')return undefined;if(k==='length'||k==='name')return mk();
        
        if(k==='prototype')return t.prototype||(t.prototype={});
        if(k===Symbol.iterator)return function*(){};
        if(!(k in t)) t[k]=mk();
        return t[k];
      },
      set(t,k,v){t[k]=v;return true},
      apply(){return mk()},
      construct(){return mk()},
    });
    return p;
  }
  window.THREE=mk();
})();
