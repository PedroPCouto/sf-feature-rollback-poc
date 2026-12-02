public with sharing class ShipmentService {
    public static void markShipped(Set<Id> shipmentIds) {
        List<Shipment__c> shipments = [SELECT Id, Status__c FROM Shipment__c WHERE Id IN :shipmentIds];
        for (Shipment__c shipment : shipments) {
            shipment.Status__c = 'Shipped';
        }
        update shipments;
    }

    public static void assignTrackingNumber(Id shipmentId, String trackingNumber) {
        if (String.isBlank(trackingNumber)) {
            throw new IllegalArgumentException('Tracking number is required');
        }
        update new Shipment__c(Id = shipmentId, Tracking_Number__c = trackingNumber.trim().toUpperCase());
    }

    public static Integer getSlaDays(Id shipmentId) {
        Shipment__c shipment = [SELECT Priority__c FROM Shipment__c WHERE Id = :shipmentId];
        return ShipmentSlaCalculator.slaDays(shipment.Priority__c);
    }
}
