'use client';

import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { INDONESIA_BOUNDS } from '@clinic-fourteens/shared';
import { Loader2, LocateFixed, MapPin, WifiOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

function clampIndonesia(lat: number, lng: number): { lat: number; lng: number } {
  return {
    lat: Math.min(INDONESIA_BOUNDS.LAT_MAX, Math.max(INDONESIA_BOUNDS.LAT_MIN, Number(lat.toFixed(6)))),
    lng: Math.min(INDONESIA_BOUNDS.LNG_MAX, Math.max(INDONESIA_BOUNDS.LNG_MIN, Number(lng.toFixed(6)))),
  };
}

export interface ReverseGeocodeResult {
  province?: string;
  city?: string;
  district?: string;
  postalCode?: string;
  streetAddress?: string;
}

export interface AddressLeafletMapProps {
  latitude: number;
  longitude: number;
  onChange: (coords: { latitude: number; longitude: number }) => void;
  onReverseGeocode?: (result: ReverseGeocodeResult) => void;
}

export default function AddressLeafletMap({
  latitude,
  longitude,
  onChange,
  onReverseGeocode,
}: AddressLeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [tilesUnavailable, setTilesUnavailable] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupStatus, setLookupStatus] = useState<string | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const bounds = L.latLngBounds(
      [INDONESIA_BOUNDS.LAT_MIN, INDONESIA_BOUNDS.LNG_MIN],
      [INDONESIA_BOUNDS.LAT_MAX, INDONESIA_BOUNDS.LNG_MAX],
    );

    const start = clampIndonesia(latitude, longitude);
    const map = L.map(el, {
      center: [start.lat, start.lng],
      zoom: 13,
      minZoom: 4,
      maxZoom: 18,
      maxBounds: bounds,
      maxBoundsViscosity: 1.0,
    });

    const tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    });

    let loadedAnyTile = false;
    let errorCount = 0;
    tileLayer.on('tileload', () => {
      loadedAnyTile = true;
      setTilesUnavailable(false);
    });
    tileLayer.on('tileerror', () => {
      errorCount += 1;
      if (!loadedAnyTile && errorCount >= 2) {
        setTilesUnavailable(true);
      }
    });
    const fallbackTimer = window.setTimeout(() => {
      if (!loadedAnyTile) setTilesUnavailable(true);
    }, 3500);

    tileLayer.addTo(map);

    const pinIcon = L.divIcon({
      className: 'cf-map-pin',
      html: '<div style="width:22px;height:22px;border-radius:9999px 9999px 9999px 0;transform:rotate(-45deg);background:#0F2942;border:2px solid #FBFBFB;box-shadow:0 2px 8px rgba(15,41,66,0.35);"></div>',
      iconSize: [22, 22],
      iconAnchor: [11, 22],
    });

    const marker = L.marker([start.lat, start.lng], {
      draggable: true,
      icon: pinIcon,
      title: 'Drag to adjust delivery pinpoint',
    }).addTo(map);

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      const clamped = clampIndonesia(pos.lat, pos.lng);
      marker.setLatLng([clamped.lat, clamped.lng]);
      onChangeRef.current({ latitude: clamped.lat, longitude: clamped.lng });
    });

    map.on('click', (event: L.LeafletMouseEvent) => {
      const clamped = clampIndonesia(event.latlng.lat, event.latlng.lng);
      marker.setLatLng([clamped.lat, clamped.lng]);
      onChangeRef.current({ latitude: clamped.lat, longitude: clamped.lng });
    });

    mapRef.current = map;
    markerRef.current = marker;

    return () => {
      window.clearTimeout(fallbackTimer);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // Intentionally initialize map once; coordinate updates synchronize in the effect below
  }, []);

  useEffect(() => {
    const marker = markerRef.current;
    const map = mapRef.current;
    if (!marker || !map) return;
    const clamped = clampIndonesia(latitude, longitude);
    const current = marker.getLatLng();
    if (Math.abs(current.lat - clamped.lat) > 0.00001 || Math.abs(current.lng - clamped.lng) > 0.00001) {
      marker.setLatLng([clamped.lat, clamped.lng]);
      map.panTo([clamped.lat, clamped.lng], { animate: false });
    }
  }, [latitude, longitude]);

  const handleReverseGeocode = async () => {
    if (!onReverseGeocode || lookupBusy) return;
    setLookupBusy(true);
    setLookupStatus(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4000);
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        latitude.toFixed(6),
      )}&lon=${encodeURIComponent(longitude.toFixed(6))}&accept-language=id,en`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        setLookupStatus('Address lookup unavailable right now. Please enter the street address manually.');
        return;
      }
      const data = (await res.json()) as {
        display_name?: string;
        address?: Record<string, string | undefined>;
      };
      const addr = data.address ?? {};
      const streetParts = [addr.road, addr.house_number, addr.neighbourhood ?? addr.suburb].filter(
        Boolean,
      );
      const streetAddress =
        streetParts.length > 0
          ? streetParts.join(', ').slice(0, 300)
          : data.display_name
            ? data.display_name.slice(0, 300)
            : undefined;
      const rawPostal = addr.postcode ? addr.postcode.replace(/[^0-9]/g, '').slice(0, 5) : undefined;
      onReverseGeocode({
        province: addr.state ?? addr.province,
        city: addr.city ?? addr.county ?? addr.town,
        district: addr.city_district ?? addr.suburb ?? addr.village,
        postalCode: rawPostal && rawPostal.length === 5 ? rawPostal : undefined,
        streetAddress,
      });
      setLookupStatus('Address fields updated from the selected pin. Review before saving.');
    } catch {
      setLookupStatus('Address lookup unavailable (offline or blocked). You can type the address manually.');
    } finally {
      window.clearTimeout(timer);
      setLookupBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="relative overflow-hidden rounded-lg border border-cf-border-strong bg-cf-cyan/30">
        <div
          ref={containerRef}
          aria-label="OpenStreetMap Indonesia delivery pinpoint map"
          className="h-56 w-full sm:h-64"
        />
        {tilesUnavailable ? (
          <div
            role="status"
            className="pointer-events-none absolute inset-x-3 bottom-3 z-[400] flex items-center gap-2 rounded-md border border-[#F5C690] bg-cf-apricot/95 px-3 py-2 text-xs font-medium text-cf-umber shadow-card"
          >
            <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Map tiles are temporarily unavailable. You can still enter exact latitude and
              longitude manually below.
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-mono text-[11px] text-cf-muted tabular-nums">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-cf-navy" aria-hidden="true" />
          <span>
            Pin: {latitude.toFixed(6)}, {longitude.toFixed(6)} · &copy; OpenStreetMap contributors
          </span>
        </p>

        {onReverseGeocode ? (
          <button
            type="button"
            disabled={lookupBusy}
            onClick={() => void handleReverseGeocode()}
            className="inline-flex items-center gap-1.5 rounded-pill border border-cf-border-strong bg-white px-3 py-1 text-[11px] font-semibold text-cf-navy hover:bg-cf-cyan/60 disabled:opacity-60"
          >
            {lookupBusy ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <LocateFixed className="h-3 w-3" aria-hidden="true" />
            )}
            <span>Use current pin to fill address</span>
          </button>
        ) : null}
      </div>

      {lookupStatus ? (
        <p role="status" className="text-[11px] font-medium text-cf-navy">
          {lookupStatus}
        </p>
      ) : null}
    </div>
  );
}
