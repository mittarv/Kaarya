import { useEffect, useState } from "react";
import { api } from "./api";
import { FALLBACK_COUNTRIES, type CountryOption } from "./country-options";

export const useCountryCatalog = () => {
  const [countries, setCountries] = useState<CountryOption[]>(FALLBACK_COUNTRIES);

  useEffect(() => {
    void api<{ success: true; data: CountryOption[] }>("/api/catalog/countries")
      .then((body) => {
        if (Array.isArray(body.data) && body.data.length > 0) {
          setCountries(body.data);
        }
      })
      .catch(() => {
        // Keep the fallback list so country fields stay usable offline.
      });
  }, []);

  return countries;
};
