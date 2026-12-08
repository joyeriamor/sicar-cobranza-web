'use strict';
(function(){
 const allowed=['claro','oscuro','arena'];
 function apply(value){const theme=allowed.includes(value)?value:'claro';document.documentElement.dataset.theme=theme;try{localStorage.setItem('amor-theme',theme);}catch{}document.querySelectorAll('[data-theme-select]').forEach(el=>el.value=theme);return theme;}
 let stored;try{stored=localStorage.getItem('amor-theme');}catch{}apply(stored);
 document.addEventListener('change',event=>{if(event.target.matches('[data-theme-select]'))apply(event.target.value);});
 document.addEventListener('DOMContentLoaded',()=>apply(document.documentElement.dataset.theme));
 window.AmorTheme={apply};
})();
