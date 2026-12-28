import { useState } from "react";
import { useApp, useQuery } from "../context";
import { Button, Modal } from "./UI";
import { api, errorMessage } from "../api";
export default function PlacesActions() {
  const { user, t, refresh } = useApp(),
    [kind, setKind] = useState(""),
    [error, show] = useState(""),
    [busy, wait] = useState(false);
  const places = useQuery(kind === "division" ? "/workspace/locations" : null);
  const open = (k) => {
    show("");
    setKind(k);
  };
  async function save(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    wait(true);
    try {
      if (kind === "site")
        await api.post("/equipment/locations", {
          name: f.get("name"),
          division: f.get("division"),
        });
      else
        await api.post("/inventory/divisions", {
          location_id: Number(f.get("site")),
          division_name: f.get("division"),
        });
      refresh();
      setKind("");
    } catch (x) {
      show(errorMessage(x));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <div className="eq-actions">
        {user.permissions?.includes("controllers.manage") && (
          <Button data-guide="location-add" onClick={() => open("site")}>
            + {t("Add location")}
          </Button>
        )}
        {user.permissions?.includes("inventory.add") && (
          <Button
            data-guide="division-add"
            variant="secondary"
            onClick={() => open("division")}
          >
            + {t("Add division")}
          </Button>
        )}
      </div>
      {kind && (
        <Modal
          title={t(kind === "site" ? "Add location" : "Add division")}
          onClose={() => {
            if (!busy) setKind("");
          }}
        >
          <form className="eq-form" onSubmit={save}>
            {kind === "site" ? (
              <label>
                {t("Location")}
                <input name="name" required maxLength={100} />
              </label>
            ) : (
              <label>
                {t("Location")}
                <select required name="site" defaultValue="">
                  <option value="">{t("Select location")}</option>
                  {places.data?.locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {t("Division")}
              <input required name="division" maxLength={100} />
            </label>
            {(error || places.error) && (
              <p role="alert">{error || places.error}</p>
            )}
            <div className="eq-actions">
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => setKind("")}
              >
                {t("Cancel")}
              </Button>
              <Button disabled={busy}>{t("Save")}</Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
