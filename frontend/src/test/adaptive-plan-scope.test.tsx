/** test_mock: reject mismatched responses before they become a learner's planning state. */
import { beforeEach, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { ApiError, api, put } from "../api";
import { saveAdaptivePlan, useAdaptivePlan, type AdaptivePlan } from "../features/adaptive-learning/api";

vi.mock("../api", async original => ({ ...(await original<object>()), api: vi.fn(), put: vi.fn() }));
const plan = { course_id: "c1", edition_id: "e1", revision: 2 } as AdaptivePlan;
const write = { edition_id: "e1", revision: 1, mode: "checkpoint" as const };
function mount(edition?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["me"], { id: "test_mock_student" });
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { ...renderHook(() => useAdaptivePlan("c1", edition), { wrapper }), client };
}
beforeEach(() => { vi.mocked(api).mockReset(); vi.mocked(put).mockReset(); });

it.each([
  { ...plan, course_id: "other" },
  { ...plan, edition_id: "old" },
  null,
])("rejects a mismatched or missing explicitly scoped plan", async response => {
  vi.mocked(api).mockResolvedValue(response);
  const { result, client } = mount("e1");
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(result.current.error?.message).toMatch(/课程或版本/);
  expect(client.getQueryData(["adaptive-plan", "test_mock_student", "c1", "e1"])).toBeUndefined();
});

it("accepts the server's current edition when the route has not pinned an edition", async () => {
  vi.mocked(api).mockResolvedValue({ ...plan, edition_id: "new" });
  const { result } = mount();
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data?.edition_id).toBe("new");
});

it.each([{ ...plan, course_id: "other" }, { ...plan, edition_id: "old" }, null])("treats a mismatched write response as an unknown outcome", async response => {
  vi.mocked(put).mockResolvedValue(response);
  await expect(saveAdaptivePlan("c1", write)).rejects.toMatchObject({
    name: "Error", outcomeUnknown: true,
  } satisfies Partial<ApiError>);
});

it("returns the confirmed saved plan without changing the requested scope", async () => {
  vi.mocked(put).mockResolvedValue(plan);
  await expect(saveAdaptivePlan("c1", write)).resolves.toEqual(plan);
  expect(put).toHaveBeenCalledWith("/courses/c1/adaptive-plan", write);
});
