import { expect, it, vi } from "vitest";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { watchSession } from "@/lib/watch-session";
const session = {user:{id:"account"}} as Session;
function setup(){
 let event!: (event:AuthChangeEvent,s:Session|null)=>void;
 let resolve!: (value: {data:{session:Session|null};error:null|Error})=>void;
 const unsubscribe=vi.fn(),receive=vi.fn(),failed=vi.fn();
 const auth={onAuthStateChange:(listener:typeof event)=>{event=listener;return{data:{subscription:{unsubscribe}}};},getSession:()=>new Promise(r=>{resolve=r;})};
 const stop=watchSession(auth as unknown as Parameters<typeof watchSession>[0],receive,failed);
 return {event,resolve,receive,failed,stop,unsubscribe};
}
it("restores the persisted session on startup",async()=>{const s=setup();s.resolve({data:{session},error:null});await Promise.resolve();expect(s.receive).toHaveBeenCalledWith(session,"INITIAL_SESSION");});
it("ignores a stale null bootstrap result after login",async()=>{const s=setup();s.event("SIGNED_IN",session);s.resolve({data:{session:null},error:null});await Promise.resolve();expect(s.receive).toHaveBeenCalledTimes(1);expect(s.receive).toHaveBeenCalledWith(session,"SIGNED_IN");});
it("never resurrects a stored session after a newer sign-out",async()=>{const s=setup();s.event("SIGNED_OUT",null);s.resolve({data:{session},error:null});await Promise.resolve();expect(s.receive).toHaveBeenCalledTimes(1);expect(s.receive).toHaveBeenCalledWith(null,"SIGNED_OUT");});
it("reports a failed restore without replacing the session with null",async()=>{const s=setup();s.resolve({data:{session:null},error:new Error("network")});await Promise.resolve();expect(s.failed).toHaveBeenCalledOnce();expect(s.receive).not.toHaveBeenCalled();});
it("ignores pending reads and events after unmount",async()=>{const s=setup();s.stop();s.event("SIGNED_OUT",null);s.resolve({data:{session},error:null});await Promise.resolve();expect(s.receive).not.toHaveBeenCalled();expect(s.unsubscribe).toHaveBeenCalledOnce();});

it("ignores a delayed initial-session event after a newer login",()=>{const s=setup();s.event("SIGNED_IN",session);s.event("INITIAL_SESSION",null);expect(s.receive).toHaveBeenCalledTimes(1);expect(s.receive).toHaveBeenCalledWith(session,"SIGNED_IN");});
