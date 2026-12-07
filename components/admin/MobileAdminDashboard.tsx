"use client";

import MobileStats from "@/components/admin/MobileStats";
import MobileQuickActions from "@/components/admin/MobileQuickActions";
import MobileRecentOrders from "@/components/admin/MobileRecentOrders";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";

type RecentOrder = {
  id: string;
  customer: string;
  total: number;
  status: "Pendiente" | "Preparando" | "En camino" | "Entregado";
};

type Props = {
  ordersCount: number;
  sales: number;
  productsCount: number;
  customersCount: number;
  recentOrders: RecentOrder[];
};

export default function MobileAdminDashboard({
  ordersCount,
  sales,
  productsCount,
  customersCount,
  recentOrders,
}: Props) {

  return (
    <main className="min-h-screen bg-gray-50 px-4 pb-24 pt-5">
      <AdminPageHeader className="!mb-5" eyebrow="Administración" title="Resumen de tu tienda" />

      <MobileStats
        orders={ordersCount}
        sales={sales}
        products={productsCount}
        customers={customersCount}
      />

      <div className="mt-7">
        <MobileQuickActions />
      </div>

      <div className="mt-7">
        <MobileRecentOrders orders={recentOrders} />
      </div>
    </main>
  );
}
