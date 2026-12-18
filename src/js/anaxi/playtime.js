import * as api from "./client";

// Sample once a second; never block simulation or listen to individual user inputs.
// Visible, unpaused gameplay counts even when the player is watching a factory run.
export function startPlaytime(gameId, isActive) {
    if (!api.isAnaxiOrigin()) return () => {};
    let stopped=false, timer=null, activeBefore=false, last=performance.now(), pending=0, sending=false;
    function sample() {
        const now=performance.now(), delta=now-last;
        last=now;
        const active=api.canTrackPlaytime() && document.visibilityState==="visible" && isActive();
        if(active && activeBefore && delta>=0 && delta<=2000) pending+=delta/1000;
        activeBefore=active;
        if(pending>=60) flush();
    }
    function flush() {
        if(sending || !api.canTrackPlaytime()) return;
        const seconds=Math.min(60,Math.floor(pending));
        if(seconds<1) return;
        pending-=seconds;
        sending=true;
        // Never retry an uncertain delivery: avoid reporting the same interval twice.
        api.reportPlaytime(gameId,seconds,crypto.randomUUID()).catch(()=>{}).finally(()=>{
            sending=false;
            if(stopped && pending>=1) flush();
        });
    }
    function visibility() {
        activeBefore=false;
        last=performance.now();
        if(document.visibilityState!=="visible") flush();
    }
    function pagehide() {
        sample();
        flush();
        activeBefore=false;
    }
    api.restoreSession().then(()=>{
        if(stopped || !api.canTrackPlaytime()) return;
        last=performance.now();
        timer=setInterval(sample,1000);
        document.addEventListener("visibilitychange",visibility);
        window.addEventListener("pagehide",pagehide);
    }).catch(()=>{});
    return () => {
        if(stopped) return;
        if(timer!==null) {
            sample();
            clearInterval(timer);
            document.removeEventListener("visibilitychange",visibility);
            window.removeEventListener("pagehide",pagehide);
        }
        stopped=true;
        flush();
    };
}
