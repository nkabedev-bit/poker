export const physicalPrizeOrder = ["hoodie", "shirt", "deck", "socks"] as const;
export type PhysicalPrize = (typeof physicalPrizeOrder)[number];

export const prizeTitles: Record<PhysicalPrize, string> = {
  hoodie: "Именная толстовка",
  shirt: "Клубная футболка",
  deck: "Колода карт",
  socks: "Клубные носки",
};

export type PrizeWin = {
  id: string;
  prize: PhysicalPrize;
  player_name: string;
  created_at: string;
  issued_at: string | null;
};
