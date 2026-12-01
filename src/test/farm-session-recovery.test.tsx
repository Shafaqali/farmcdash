import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FarmProvider, useFarm } from "@/lib/farm-data";
const mocks=vi.hoisted(()=>({session:vi.fn(),role:vi.fn(),signOut:vi.fn()}));
vi.mock("@/lib/background-notices",()=>({syncBackgroundNotices:vi.fn().mockResolvedValue(undefined)}));
vi.mock("@/lib/local-alerts",()=>({clearPhoneAlerts:vi.fn().mockResolvedValue(undefined)}));
vi.mock("@/lib/private-photo-urls",()=>({clearPrivatePhotoUrls:vi.fn(),privatePhotoUrls:vi.fn().mockResolvedValue(new Map())}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{auth:{getSession:mocks.session,signOut:mocks.signOut,onAuthStateChange:()=>({data:{subscription:{unsubscribe:vi.fn()}}})},from:(table:string)=>{
 const query={select:()=>query,eq:()=>query,order:()=>query,single:()=>mocks.role(),then:(resolve:(value:unknown)=>unknown)=>Promise.resolve({data:[],error:null}).then(resolve)};
 return query;
}}}));
const saved={user:{id:"account",email:"owner@example.com",user_metadata:{full_name:"Owner"}}};
function Probe(){const farm=useFarm();return <><p>Account: {farm.uid??"none"}</p><p>Role: {farm.role??"none"}</p><p>{farm.authError}</p><p>{farm.roleError}</p><button onClick={farm.retryAuth}>Retry session</button><button onClick={farm.retryAccount}>Retry account</button></>;}
beforeEach(()=>{vi.clearAllMocks();mocks.session.mockResolvedValue({data:{session:saved},error:null});mocks.role.mockResolvedValue({data:{role:"owner"},error:null});});afterEach(cleanup);
it("retries permission loading without signing out or losing the saved session",async()=>{
 mocks.role.mockResolvedValueOnce({data:null,error:{message:"maintenance"}});
 render(<FarmProvider><Probe/></FarmProvider>);
 await screen.findByText(/permissions could not be loaded/);expect(screen.getByText("Account: account")).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"Retry account"}));await screen.findByText("Role: owner");
 expect(mocks.signOut).not.toHaveBeenCalled();expect(screen.getByText("Account: account")).toBeInTheDocument();
});
it("retries a failed session restore without clearing storage or signing out",async()=>{
 mocks.session.mockRejectedValueOnce(new Error("offline"));render(<FarmProvider><Probe/></FarmProvider>);
 await screen.findByText(/Could not restore your session/);fireEvent.click(screen.getByRole("button",{name:"Retry session"}));
 await screen.findByText("Role: owner");expect(screen.getByText("Account: account")).toBeInTheDocument();expect(mocks.signOut).not.toHaveBeenCalled();
 await waitFor(()=>expect(screen.queryByText(/Could not restore your session/)).not.toBeInTheDocument());
});
