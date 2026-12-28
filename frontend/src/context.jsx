import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
} from "react";
import { api, errorMessage, presetRange } from "./api";
import { translator } from "./locale";
import toast from "react-hot-toast";
const AppContext = createContext(null);
export function AppProvider({ children }) {
  const [user, setUser] = useState(null),
    [booting, setBooting] = useState(true),
    [bootError, setBootError] = useState(null),
    [bootAttempt, setBootAttempt] = useState(0),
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
    const controller = new AbortController();
    const options = { signal: controller.signal, timeout: 8000 };
    setBooting(true);
    setBootError(null);
    Promise.all([
      api.get("/auth/profile", options).catch(e => {
        if (e.response?.status === 401) return null;
        throw e;
      }),
      api.get("/config", options).catch(e => e.response?.status===401 ? {data:{}} : Promise.reject(e)),
    ]).then(([p, c]) => {
      if (active) {
        setUser(p?.data.user || null);
        setConfig(c.data);
      }
    }).catch(e => {
      if (active) setBootError(errorMessage(e));
    }).finally(() => {
      if (active) setBooting(false);
    });
    const expired = () => {
      setUser(null);
      toast.error("Your session expired. Please sign in again.");
    };
    window.addEventListener("session-expired", expired);
    return () => {
      active = false;
      controller.abort();
      window.removeEventListener("session-expired", expired);
    };
  }, [bootAttempt]);
  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    let pending = false;
    async function loadCatalogConfig() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const response = await api.get("/config", { signal: controller.signal, timeout: 8000 });
        if (!controller.signal.aborted) setConfig(response.data);
      } catch {
        // The last successful configuration stays usable while the connection recovers.
      } finally {
        pending = false;
      }
    }
    loadCatalogConfig();
    const timer = setInterval(loadCatalogConfig, 30000);
    window.addEventListener("online", loadCatalogConfig);
    document.addEventListener("visibilitychange", loadCatalogConfig);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("online", loadCatalogConfig);
      document.removeEventListener("visibilitychange", loadCatalogConfig);
    };
  }, [user?.id, revision]);
  return (
    <AppContext.Provider
      value={{
        language,
        setLanguage,
        advanced: advanced && (user?.access_role === "TECHNICIAN" || !!user?.permissions?.includes("controllers.manage")),
        setAdvanced,
        theme,
        setTheme,
        selectedLocation: user?.access_location_id ? String(user.access_location_id) : selectedLocation,
        setSelectedLocation,
        t: translator(language),
        user,
        setUser,
        booting,
        bootError,
        retryBoot: () => setBootAttempt(n => n + 1),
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
  const lastRequest = useRef(null);
  useEffect(() => {
    if (!url) {
      lastRequest.current = null;
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    let active = true,
      busy = false;
    const controller = new AbortController();
    const request = JSON.stringify([url, key]);
    if (lastRequest.current !== request) {
      setData(null);
      setLoading(true);
      setUpdated(null);
    }
    lastRequest.current = request;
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
    const resume = () => { if (!document.hidden) load(); };
    if (poll) {
      window.addEventListener("online", resume);
      document.addEventListener("visibilitychange", resume);
    }
    return () => {
      active = false;
      controller.abort();
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
      if (interval) clearInterval(interval);
    };
  }, [url, key, revision, poll]);
  return { data, loading, error, updated };
}
