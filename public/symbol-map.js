/* Exness symbol -> the same instrument's name on other brokers, only where the name differs (an identical name
   matches by itself). Names are written as norm()ed: no "_" or "/". A name is used only if the broker lists it.
   Checked against this account's instrument lists (2027-01-01); recheck with tools/instruments.mjs.
   A list is tried in order. */
globalThis.SymbolMap = {
  // Metals
  XAUUSD: { capital: ['GOLD'] },
  XAGUSD: { capital: ['SILVER'] },
  XPTUSD: { capital: ['PLATINUM'] },
  XPDUSD: { capital: ['PALLADIUM'] },
  XCUUSD: { capital: ['COPPER'] },
  XALUSD: { capital: ['ALUMINUM'] },
  XNIUSD: { capital: ['NICKEL'] },
  XZNUSD: { capital: ['MZN3'] },
  XPBUSD: { capital: ['LEAD'] },
  // Shares with another ticker (Facebook is now Meta)
  FB: { capital: ['META'] },
  // Energy
  USOIL: { oanda: ['WTICOUSD'], capital: ['OILCRUDE'], ctrader: ['XTIUSD'] },
  UKOIL: { oanda: ['BCOUSD'], capital: ['OILBRENT'], ctrader: ['XBRUSD'] },
  XNGUSD: { oanda: ['NATGASUSD'], capital: ['NATURALGAS'] },
  // Indices
  US500: { oanda: ['SPX500USD'] },
  USTEC: { oanda: ['NAS100USD'], capital: ['US100'] },
  US30: { oanda: ['US30USD'] },
  DE30: { oanda: ['DE30EUR'], capital: ['DE40'] },
  UK100: { oanda: ['UK100GBP'] },
  JP225: { oanda: ['JP225YJPY', 'JP225USD'], capital: ['J225'] }, // yen contract first, like Exness
  HK50: { oanda: ['HK33HKD'] },
  AUS200: { oanda: ['AU200AUD'], capital: ['AU200'] },
  FR40: { oanda: ['FR40EUR'], ctrader: ['F40'] },
  STOXX50: { oanda: ['EU50EUR'], capital: ['EU50'] },
};
