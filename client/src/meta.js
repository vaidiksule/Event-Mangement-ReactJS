import { createContext, useContext } from 'react';

export const MetaContext = createContext({ meta: null, refreshMeta: () => {}, logout: () => {} });
export const useMeta = () => useContext(MetaContext);
