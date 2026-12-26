/**
 * Keeps the page's text on screen when one of our scripts fails to load.
 *
 * The server always sends the full page. If a shared script then fails (a
 * dropped request, or a crawler that skips it), React cannot start and
 * removes the whole document, leaving a blank page. Google saved a blank copy
 * of /blog/airport-lounge-cost-canada that way on 2026-12-12.
 *
 * This runs inline at the end of <body>, so it needs no other file. It keeps
 * the page as the server sent it, and puts it back if <main> disappears while
 * the visitor is still on the same address. The layout always renders <main>,
 * so that only happens when the whole page was removed. The restored page is
 * plain HTML: links work, menus and maps do not.
 *
 * Plain ES5 on purpose: it is not compiled.
 */
export const PAGE_GUARD_SCRIPT = `(function(){
var d=document;
if(!d.querySelector('main')||!window.MutationObserver)return;
function here(){return location.pathname+location.search}
function attrs(el){return [].map.call(el.attributes,function(a){return [a.name,a.value]})}
function put(el,list){list.forEach(function(a){el.setAttribute(a[0],a[1])})}
var url=here(),root=attrs(d.documentElement),bodyAttrs=attrs(d.body);
var head=d.head.innerHTML,body=d.body.innerHTML,timer=0;
function restore(){
timer=0;
if(here()!==url){watch.disconnect();return}
if(d.querySelector('main'))return;
watch.disconnect();
var html=d.documentElement||d.appendChild(d.createElement('html'));
var hd=d.head||html.insertBefore(d.createElement('head'),html.firstChild);
var bd=d.body||html.appendChild(d.createElement('body'));
[html,bd].forEach(function(el){attrs(el).forEach(function(a){el.removeAttribute(a[0])})});
put(html,root);put(bd,bodyAttrs);
hd.innerHTML=head;bd.innerHTML=body;
html.setAttribute('data-page-guard','restored')}
var watch=new MutationObserver(function(){
if(here()!==url){watch.disconnect();return}
if(!timer&&!d.querySelector('main'))timer=setTimeout(restore,500)});
watch.observe(d,{childList:true,subtree:true});
})()`
