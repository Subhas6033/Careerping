import { QueryClient } from "@tanstack/react-query";
import { isAxiosError, isCancel } from "axios";

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 2 * 60_000,
        retry: (failures, error) => {
          if (failures >= 1 || !isAxiosError(error) || isCancel(error)) return false;
          return !error.response || error.response.status >= 500;
        },
      },
    },
  });
}
