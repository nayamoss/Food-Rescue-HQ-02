// Shapes the API returns (server types re-exported for the browser).
export type { ActiveView } from "@/lib/server/store";
export interface EventRow { _id: string; name: string; venue: string; date: string; goodForMinutes: number; items: { item: string; ordered: number }[] }
export interface PlaceRow { _id: string; name: string; type: "shelter" | "kitchen" | "food bank"; distanceMiles: number; capacity: number; accepts: ("prepared" | "packaged" | "drinks")[]; address?: string; phoneSet: boolean; phoneLast4: string }
export interface VolunteerRow { _id: string; name: string; optedIn: boolean; status: string; phoneSet: boolean; phoneLast4: string }
export interface Mine { role: "owner" | "member" | null; org: { _id: string; name: string; defaultGoodForMinutes: number; phoneSet: boolean; phoneLast4: string } | null }
