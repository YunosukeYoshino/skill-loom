import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

export function useWorkbenchMetadata() {
  return useQuery({
    queryKey: ["workbench"],
    queryFn: api.workbench,
    staleTime: 30_000,
  });
}
