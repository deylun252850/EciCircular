import { useCallback, useEffect, useState } from 'react';
import { clearRequests as clearStoredRequests, createRequest, deleteRequest as deleteStoredRequest, loadRequests } from '../services/storageService';
import type { RecyclingRequest } from '../types';

export function useRequests() {
  const [requests, setRequests] = useState<RecyclingRequest[]>([]);
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    let active = true;

    async function fetchRequests() {
      try {
        const data = await loadRequests();
        if (active) {
          setRequests(data);
          setStorageError(false);
        }
      } catch {
        if (active) {
          setStorageError(true);
        }
      }
    }

    void fetchRequests();
    return () => {
      active = false;
    };
  }, []);

  const addRequest = useCallback(async (request: RecyclingRequest) => {
    try {
      const savedRequest = await createRequest(request);
      setRequests((current) => [
        savedRequest,
        ...current.filter((item) => item.id !== savedRequest.id),
      ]);
      setStorageError(false);
      return savedRequest;
    } catch (error) {
      setStorageError(true);
      throw error;
    }
  }, []);

  const deleteRequest = useCallback(async (id: string) => {
    try {
      await deleteStoredRequest(id);
      setRequests((current) => current.filter((item) => item.id !== id));
      setStorageError(false);
    } catch (error) {
      setStorageError(true);
      throw error;
    }
  }, []);

  const clearRequests = useCallback(async () => {
    try {
      await clearStoredRequests();
      setRequests([]);
      setStorageError(false);
    } catch (error) {
      setStorageError(true);
      throw error;
    }
  }, []);

  return { requests, addRequest, deleteRequest, clearRequests, storageError };
}
