import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import { api, errorMessage, presetRange } from "./api";
import { translator } from "./locale";
import toast from "react-hot-toast";
const AppContext = createContext(null);
export function AppProvider({ children }) {
  const [user, setUser] = useState(null),
    [booting, setBooting] = useState(true),
    [config, setConfig] = useState(null);
  const [range, setRange] = useState(presetRange(7)),
    [period, setPeriod] = useState("7"),
    [revision, setRevision] = useState(0);
  const [language, setLanguage] = useState(
    () => localStorage.getItem("lighting-language") || "en",
  );
  const [advanced, setAdvanced] = useState(
    () => localStorage.getItem("lighting-view") === "advanced",
  );
  const [theme, setTheme] = useState(
    () => localStorage.getItem("lighting-theme") || "light",
  );
  const [selectedLocation, setSelectedLocation] = useState(
    () => localStorage.getItem("lighting-location") || "",
  );
  useEffect(() => {
    document.documentElement.lang = language;
    localStorage.setItem("lighting-language", language);
  }, [language]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("lighting-theme", theme);
  }, [theme]);
  useEffect(
    () =>
      localStorage.setItem("lighting-view", advanced ? "advanced" : "simple"),
    [advanced],
  );
  useEffect(
    () => localStorage.setItem("lighting-location", selectedLocation),
    [selectedLocation],
  );
  const refresh = useCallback(() => setRevision((v) => v + 1), []);
  useEffect(() => {
    let active = true;
    Promise.all([
      api.get("/auth/profile").catch(() => null),
      api.get("/config").catch(() => null),
    ]).then(([p, c]) => {
      if (active) {
        setUser(p?.data.user || null);
        setConfig(c?.data || null);
        setBooting(false);
      }
    });
    const expired = () => {
      setUser(null);
      toast.error("Your session expired. Please sign in again.");
    };
    window.addEventListener("session-expired", expired);
    return () => {
      active = false;
      window.removeEventListener("session-expired", expired);
    };
  }, []);
  return (
    <AppContext.Provider
      value={{
        language,
        setLanguage,
        advanced,
        setAdvanced,
        theme,
        setTheme,
        selectedLocation,
        setSelectedLocation,
        t: translator(language),
        user,
        setUser,
        booting,
        config,
        range,
        setRange,
        period,
        setPeriod,
        revision,
        refresh,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}
export const useApp = () => useContext(AppContext);
export function useQuery(url, params = {}, { poll = false } = {}) {
  const [data, setData] = useState(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(null),
    [updated, setUpdated] = useState(null);
  const { revision } = useApp();
  const key = JSON.stringify(params);
  useEffect(() => {
    if (!url) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    let active = true,
      busy = false;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    async function load() {
      if (busy) return;
      busy = true;
      try {
        const response = await api.get(url, {
          params: JSON.parse(key),
          signal: controller.signal,
        });
        if (active) {
          setData(response.data);
          setError(null);
          setUpdated(new Date());
        }
      } catch (e) {
        if (active && e.code !== "ERR_CANCELED") setError(errorMessage(e));
      } finally {
        busy = false;
        if (active) setLoading(false);
      }
    }
    load();
    const interval = poll
      ? setInterval(
          () => {
            if (!document.hidden) load();
          },
          typeof poll === "number" ? poll : 30000,
        )
      : null;
    return () => {
      active = false;
      controller.abort();
      if (interval) clearInterval(interval);
    };
  }, [url, key, revision, poll]);
  return { data, loading, error, updated };
}
