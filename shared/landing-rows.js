// A row of `landings`: a market's quiz or its custom landing. Whether buyers can open it.
export const isLive = row => Boolean(row?.kind === 'custom' ? row.customPublicationId : row?.publicationId);
